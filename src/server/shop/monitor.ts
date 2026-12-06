import * as db from '../core/db';
import * as premku from './premku';
import { MAX_ATTEMPTS } from './orders';
import * as settings from '../core/settings';
import * as mailer from '../auth/mailer';
import { recipients, deliver, notifyAdmins } from '../auth/admin-notice';
import * as sec from '../auth/security';
import * as log from '../core/logger';
import * as heartbeat from '../core/heartbeat';
import { config } from '../core/config';
import { once } from '../core/singleton';
import { rupiah, dateTime } from '../../shared/format';
import type { HealthView, StuckRow } from '../../shared/types';

const PROFILE_EVERY_MS = 5 * 60e3;
const PROFILE_MIN_MS = 15e3;
const DOWN_GRACE_MS = 3 * 60e3;

const M = once('monitor.state', () => ({
  lastProfileAt: 0,
  checking: false,
  cache: null as { at: number; v: HealthView } | null,
  lastTry: {} as Record<string, number>,
}));

async function userMap(ids: number[]): Promise<Map<number, string>> {
  const uniq = Array.from(new Set(ids.filter((n) => Number.isInteger(n))));
  if (!uniq.length) return new Map();
  const rows = await db.col('users').findMany({ id: { $in: uniq } }, { projection: { id: 1, username: 1 } });
  return new Map(rows.map((u) => [Number(u.id), String(u.username || '')]));
}

async function stuckOrders(minutes: number): Promise<{ total: number; rows: StuckRow[] }> {
  const cutoff = new Date(Date.now() - minutes * 60e3);
  const oFilter = {
    status: { $in: ['paid', 'processing'] },
    $or: [
      { attempts: { $gte: MAX_ATTEMPTS } },
      { paid_at: { $lt: cutoff } },
      { paid_at: null, created_at: { $lt: cutoff } },
    ],
  };
  const aFilter = {
    $or: [
      { status: 'review' },
      { status: 'processing', updated_at: { $lt: cutoff } },
    ],
  };
  const [o, a, oc, ac] = await Promise.all([
    db.col('orders').findMany(oFilter, { sort: { id: 1 }, limit: 30 }),
    db.col('am_orders').findMany(aFilter, { sort: { id: 1 }, limit: 30 }),
    db.col('orders').countDocuments(oFilter),
    db.col('am_orders').countDocuments(aFilter),
  ]);
  const umap = await userMap([...o.map((x) => Number(x.user_id)), ...a.map((x) => Number(x.user_id))]);
  const mins = (d: unknown) => Math.max(0, Math.floor((Date.now() - new Date(d as string).getTime()) / 60e3));
  const rows: StuckRow[] = [
    ...o.map((r: any): StuckRow => ({
      kind: 'order',
      no: r.order_no,
      product: r.product_name,
      status: r.status,
      minutes: mins(r.paid_at || r.created_at),
      reason: r.fail_reason,
      username: umap.get(Number(r.user_id)) || '-',
    })),
    ...a.map((r: any): StuckRow => ({
      kind: 'am',
      no: r.order_no,
      product: r.kind === 'bulk' ? 'Akun AM (bulk)' : `Akun AM ${r.email || ''}`.trim(),
      status: r.status,
      minutes: mins(r.created_at),
      reason: r.fail_reason,
      username: umap.get(Number(r.user_id)) || '-',
    })),
  ];
  return { total: oc + ac, rows };
}

async function refreshSupplier(force = false): Promise<void> {
  if (!config.premku.apiKey) return;
  const age = Date.now() - M.lastProfileAt;
  if (age < (force ? PROFILE_MIN_MS : PROFILE_EVERY_MS)) return;
  M.lastProfileAt = Date.now();
  await premku.profile().catch(() => {});
}

const iso = (ms: number | null | undefined): string | null => (ms ? new Date(ms).toISOString() : null);

async function collect(): Promise<HealthView> {
  const s = await settings.get();
  const h = premku.health();
  const bal = premku.lastBalance();
  const [stuck, alerts, adminsActive, to] = await Promise.all([
    stuckOrders(s.stuck_minutes),
    db.col('alert_state').findMany({}, { sort: { k: 1 } }),
    db.col('users').findMany({ role: 'admin', status: 'active' }, { projection: { totp_enabled: 1 } }),
    recipients(),
  ]);
  const hb = heartbeat.get();
  const with2fa = adminsActive.filter((a) => Boolean(a.totp_enabled)).length;
  return {
    at: new Date().toISOString(),
    supplier: {
      state: h.state,
      saldo: bal ? bal.value : null,
      saldoAt: bal ? iso(bal.at) : null,
      lastOkAt: iso(h.lastOkAt),
      lastError: h.lastError,
      failures: h.consecutiveFailures,
      breakerOpen: h.breakerOpen,
      queued: h.queued,
    },
    threshold: s.low_balance_threshold,
    lowBalance: s.low_balance_threshold > 0 && bal !== null && bal.value < s.low_balance_threshold,
    stuck: { total: stuck.total, rows: stuck.rows, minutes: s.stuck_minutes },
    worker: { lastTickAt: iso(hb.lastTickAt), stale: hb.stale },
    smtp: mailer.smtpEnabled(),
    alertRecipients: mailer.smtpEnabled() ? to.length : 0,
    alerts: alerts.map((r: any) => ({
      key: r.k,
      state: r.state,
      since: r.since ? new Date(r.since).toISOString() : null,
      lastSentAt: r.last_sent_at ? new Date(r.last_sent_at).toISOString() : null,
      detail: r.detail,
    })),
    admins: { total: adminsActive.length, with2fa },
  };
}

async function snapshot({ refresh = false } = {}): Promise<HealthView> {
  await refreshSupplier(refresh);
  if (!refresh && M.cache && Date.now() - M.cache.at < 20e3) return M.cache.v;
  const v = await collect();
  M.cache = { at: Date.now(), v };
  return v;
}

interface Alert {
  key: string;
  firing: boolean;
  fingerprint: string;
  reminderMs: number;
  minGapMs: number;
  subject: string;
  body: string;
  recovered: { subject: string; body: string };
  detail: string;
}

async function raise(a: Alert): Promise<void> {
  const col = db.col('alert_state');
  const row = await col.findOne({ k: a.key });
  const was = Boolean(row && row.state === 'firing');
  if (a.firing) {
    const sentAgo = row && row.last_sent_at ? Date.now() - new Date(row.last_sent_at).getTime() : Infinity;
    const changed = was && row!.fingerprint !== a.fingerprint;
    const due = !was || sentAgo >= a.reminderMs || (changed && sentAgo >= a.minGapMs);
    if (!due) return;
    if (was && Date.now() - (M.lastTry[a.key] || 0) < 5 * 60e3 && !changed) return;
    M.lastTry[a.key] = Date.now();
    const d = await deliver(a.subject, a.body);
    const sentAt = d === 'failed' ? null : new Date();
    const now = new Date();
    await col.updateOne(
      { k: a.key },
      {
        $set: {
          k: a.key,
          state: 'firing',
          fingerprint: a.fingerprint,
          last_sent_at: sentAt,
          detail: a.detail.slice(0, 250),
          since: was && row?.since ? row.since : now,
          updated_at: now,
        },
      },
      { upsert: true },
    );
  } else if (was) {
    await deliver(a.recovered.subject, a.recovered.body, 'info');
    await col.updateOne(
      { k: a.key },
      { $set: { state: 'ok', fingerprint: null, detail: a.recovered.subject.slice(0, 250), since: null, updated_at: new Date() } },
    );
  }
}

const hours = (n: number) => n * 3600e3;
async function evaluate(v: HealthView): Promise<void> {
  const url = `${config.appUrl}/admin`;
  const sup = v.supplier;

  await raise({
    key: 'supplier_balance',
    firing: v.lowBalance,
    fingerprint: 'low',
    reminderMs: hours(6),
    minGapMs: 0,
    subject: 'Saldo Premku menipis',
    body: [
      'Saldo Premku di bawah batas alert.', '',
      `Saldo saat ini : ${sup.saldo === null ? '-' : rupiah(sup.saldo)}`, `Batas alert    : ${rupiah(v.threshold)}`, '',
      'Segera top up di dashboard Premku. Bila saldo habis, supplier menolak pesanan yang sudah dibayar pembeli dan sistem otomatis me-refund ke saldo pembeli.',
      `Ringkasan: ${url}`,
    ].join('\n'),
    recovered: { subject: 'Saldo Premku pulih', body: `Saldo Premku kembali di atas batas alert (${sup.saldo === null ? '-' : rupiah(sup.saldo)}).` },
    detail: `Saldo ${sup.saldo === null ? '-' : rupiah(sup.saldo)} < ${rupiah(v.threshold)}`,
  });

  const bad = sup.state === 'down' || sup.state === 'auth';
  const sinceMs = premku.health().since;
  await raise({
    key: 'supplier_down',
    firing: bad && Date.now() - sinceMs >= DOWN_GRACE_MS,
    fingerprint: sup.state,
    reminderMs: hours(2),
    minGapMs: 0,
    subject: sup.state === 'auth' ? 'Premku menolak API key / IP server' : 'Premku tidak dapat dihubungi',
    body: [
      sup.state === 'auth' ? 'Premku menolak permintaan (API key salah atau IP server belum di-whitelist).' : 'Premku terdeteksi gangguan (down / tidak merespons).', '',
      `Sejak          : ${dateTime(sinceMs)} WIB`, `Terakhir sehat : ${sup.lastOkAt ? `${dateTime(sup.lastOkAt)} WIB` : '-'}`, `Galat terakhir : ${sup.lastError || '-'}`, `Gagal berturut : ${sup.failures}`, '',
      sup.state === 'auth'
        ? 'Periksa PREMKU_API_KEY di .env dan daftarkan IP server di IP Whitelist profil Premku.'
        : 'Pesanan yang sudah dibayar tetap aman: sistem mencoba ulang otomatis dengan ref_id yang sama (saldo tidak terpotong dua kali) begitu Premku pulih.',
      `Ringkasan: ${url}`,
    ].join('\n'),
    recovered: { subject: 'Premku pulih', body: 'Premku kembali merespons normal. Pesanan tertunda diproses otomatis.' },
    detail: `${sup.state}: ${sup.lastError || '-'}`,
  });

  const lines = v.stuck.rows.slice(0, 15).map((r) => `- ${r.no}  ${r.product}  [${r.status}]  @${r.username}  ${r.minutes} mnt${r.reason ? `  (${r.reason})` : ''}`);
  const fp = sec.sha256(v.stuck.rows.map((r) => r.no).sort().join(',')).slice(0, 16);
  await raise({
    key: 'orders_stuck',
    firing: v.stuck.total > 0,
    fingerprint: fp,
    reminderMs: hours(3),
    minGapMs: 15 * 60e3,
    subject: `${v.stuck.total} pesanan macet`,
    body: [
      `${v.stuck.total} pesanan sudah dibayar tetapi belum terkirim > ${v.stuck.minutes} menit, atau butuh dicek admin:`, '', ...lines,
      v.stuck.total > lines.length ? `… dan ${v.stuck.total - lines.length} lainnya` : '', '',
      'Buka Admin → Ringkasan untuk “Coba lagi” atau Refund. Pastikan dulu di dashboard Premku bahwa supplier belum mengirim akun sebelum refund.',
      `Ringkasan: ${url}`,
    ].filter((x, i, arr) => x !== '' || arr[i - 1] !== '').join('\n'),
    recovered: { subject: 'Tidak ada pesanan macet', body: 'Semua pesanan yang tertahan sudah terkirim atau ditangani.' },
    detail: `${v.stuck.total} pesanan macet`,
  });
}

async function check(): Promise<void> {
  if (M.checking) return;
  M.checking = true;
  try {
    await refreshSupplier(false);
    const v = await collect();
    M.cache = { at: Date.now(), v };
    await evaluate(v);
  } catch (e: any) { log.error('monitor gagal', { msg: e?.message }); }
  finally { M.checking = false; }
}

async function liveness(): Promise<{ ok: boolean; db: boolean; worker: boolean }> {
  let dbOk = false;
  try { dbOk = await db.ping(); } catch { /* abaikan: best-effort */ }
  const hb = heartbeat.get(300e3);
  const workerOk = config.isVercel ? true : !hb.stale;
  return { ok: dbOk && workerOk, db: dbOk, worker: workerOk };
}

export { snapshot, check, notifyAdmins, liveness, recipients };
