import type { Row } from '../core/db';
import * as QRCode from 'qrcode';
import type { DepositListItem, DepositView, SessionUser } from '../../shared/types';
import { config } from '../core/config';
import * as db from '../core/db';
import * as premku from './premku';
import * as sec from '../auth/security';
import * as bal from './balance';
import * as settings from '../core/settings';
import * as log from '../core/logger';
import { rupiah } from '../../shared/format';
import { AppError, isDup } from '../core/errors';
import { withLock } from '../core/locks';

const byId = async (id: number): Promise<Row> => (await db.col('deposits').findOne({ id }))!;
const byNo = (no: string) => db.col('deposits').findOne({ deposit_no: no });

async function create({ user, amount, idemKey }: { user: SessionUser; amount: number; idemKey: string }): Promise<Row> {
  const s = await settings.get();
  if (!Number.isInteger(amount) || amount < s.min_deposit || amount > s.max_deposit) {
    throw new AppError(400, 'invalid_amount', `Nominal deposit harus antara ${rupiah(s.min_deposit)} dan ${rupiah(s.max_deposit)}.`);
  }
  const reuse = (p: Row) => {
    if (Number(p.amount) !== amount) throw new AppError(409, 'idempotency_conflict', 'Permintaan ini sudah dipakai untuk deposit lain. Muat ulang halaman.');
    if (p.status === 'failed') throw new AppError(502, 'payment_unavailable', 'QRIS sedang tidak tersedia. Coba lagi sebentar lagi.');
    return p;
  };
  const col = db.col('deposits');
  const fastPrior = await col.findOne({ user_id: user.id, idem_key: idemKey });
  if (fastPrior) return reuse(fastPrior);

  const d = await withLock(`deposit-idem:${user.id}:${idemKey}`, async () => {
    const prior = await col.findOne({ user_id: user.id, idem_key: idemKey });
    if (prior) return reuse(prior);
    const n = await col.countDocuments({ user_id: user.id, status: 'pending', created_at: { $gt: new Date(Date.now() - 3600e3) } });
    if (n >= 3) throw new AppError(429, 'too_many_pending', 'Masih ada deposit menunggu bayar. Selesaikan atau batalkan dulu.');

    let no: string | null = null;
    const now = new Date();
    for (let i = 0; i < 4 && !no; i++) {
      const c = sec.newNo('DP');
      try {
        const did = await db.nextSeq('deposits');
        await col.insertOne({
          id: did,
          deposit_no: c,
          user_id: user.id,
          amount,
          status: 'pending',
          idem_key: idemKey,
          pay_invoice: null,
          qr: null,
          unique_code: null,
          amount_due: amount,
          expires_at: null,
          last_check_at: null,
          credited_at: null,
          created_at: now,
          updated_at: now,
        });
        no = c;
      } catch (e) {
        if (isDup(e, 'uq_deposits_idem')) return reuse((await col.findOne({ user_id: user.id, idem_key: idemKey }))!);
        if (isDup(e, 'uq_deposits_no')) continue;
        throw e;
      }
    }
    if (!no) throw new AppError(500, 'server_error', 'Gagal membuat nomor deposit. Coba lagi.');
    return (await byNo(no))!;
  });
  return withLock(`deposit:${d.id}`, async () => _ensurePayment(await byId(d.id)));
}

async function _ensurePayment(d: Row) {
  if (d.status !== 'pending' || d.pay_invoice) return d;
  const fail = async (why: string) => {
    await db.col('deposits').updateOne(
      { id: d.id, status: 'pending', $or: [{ pay_invoice: null }, { pay_invoice: { $exists: false } }] },
      { $set: { status: 'failed', updated_at: new Date() } },
    );
    log.warn('QRIS deposit gagal', { deposit: d.deposit_no, why });
    throw new AppError(502, 'payment_unavailable', 'QRIS sedang tidak tersedia. Coba lagi sebentar lagi.');
  };
  let r;
  try { r = await premku.pay(Number(d.amount)); } catch (e: any) { return fail(e.message); }
  const amount = Number(d.amount);
  const pr = premku.parsePay(r, amount);
  if (!pr.ok) {
    log.warn('respons deposit Premku tidak valid', { problems: pr.problems.join('; '), shape: pr.shape });
    if (pr.invoice) premku.cancelPay(pr.invoice).catch(() => {});
    return fail(`respons tidak valid: ${pr.problems.join('; ')}`);
  }
  const { invoice, qr, kode, due } = pr;
  try {
    await db.col('deposits').updateOne(
      { id: d.id, status: 'pending', $or: [{ pay_invoice: null }, { pay_invoice: { $exists: false } }] },
      {
        $set: {
          pay_invoice: String(invoice).slice(0, 64),
          qr: qr.startsWith('data:image') ? qr.slice(0, 60000) : qr.slice(0, 2000),
          unique_code: kode,
          amount_due: due,
          expires_at: new Date(Date.now() + config.orderTtlMin * 60e3),
          updated_at: new Date(),
        },
      },
    );
  } catch (e) {
    if (isDup(e, 'uq_deposits_pay_invoice')) return fail('invoice pembayaran ganda dari supplier');
    throw e;
  }
  return byId(d.id);
}

async function _credit(d: Row) {
  await db.tx(async (t) => {
    const now = new Date();
    const r = await t.col('deposits').updateOne({ id: d.id, status: 'pending' }, { $set: { status: 'paid', credited_at: now, updated_at: now } });
    if (r.matchedCount === 1) {
      await bal.apply(t, { userId: d.user_id, amount: Number(d.amount), type: 'deposit', refType: 'deposit', refId: d.deposit_no, note: 'Deposit saldo' });
    }
  });
  return byId(d.id);
}

async function _check(d: Row, force?: boolean): Promise<Row> {
  const expired = d.expires_at && new Date(d.expires_at) <= new Date();
  if (!force && !expired && d.last_check_at && Date.now() - new Date(d.last_check_at).getTime() < 2000) return d;
  let st;
  try { st = premku.normPay((await premku.payStatus(d.pay_invoice)).data?.status); }
  catch (e: any) { log.warn('cek deposit gagal', { deposit: d.deposit_no, msg: e?.message }); return d; }
  await db.col('deposits').updateOne({ id: d.id }, { $set: { last_check_at: new Date() } });
  if (st === 'paid') return _credit(d);
  if (st === 'canceled' || st === 'expired') {
    await db.col('deposits').updateOne({ id: d.id, status: 'pending' }, { $set: { status: st === 'canceled' ? 'canceled' : 'expired', updated_at: new Date() } });
    return byId(d.id);
  }
  if (expired) {
    try { await premku.cancelPay(d.pay_invoice); }
    catch {
      try { if (premku.normPay((await premku.payStatus(d.pay_invoice)).data?.status) === 'paid') return _credit(d); }
      catch { return d; }
    }
    await db.col('deposits').updateOne({ id: d.id, status: 'pending' }, { $set: { status: 'expired', updated_at: new Date() } });
    return byId(d.id);
  }
  return d;
}

const reconcile = (id: number, { force = false } = {}) => withLock(`deposit:${id}`, async () => {
  let d = await byId(id);
  if (!d || d.status !== 'pending') return d;
  if (!d.pay_invoice) {
    if (Date.now() - new Date(d.created_at).getTime() > 60e3) {
      await db.col('deposits').updateOne(
        { id, status: 'pending', $or: [{ pay_invoice: null }, { pay_invoice: { $exists: false } }] },
        { $set: { status: 'failed', updated_at: new Date() } },
      );
      d = await byId(id);
    }
    return d;
  }
  return _check(d, force);
});

async function cancel(user: SessionUser, no: string): Promise<Row> {
  const f = await db.col('deposits').findOne({ deposit_no: no, user_id: user.id }, { projection: { id: 1 } });
  if (!f) throw new AppError(404, 'not_found', 'Deposit tidak ditemukan.');
  return withLock(`deposit:${f.id}`, async () => {
    let d = await byId(f.id);
    if (d.status !== 'pending') throw new AppError(409, 'not_cancelable', 'Deposit ini sudah tidak bisa dibatalkan.');
    if (d.pay_invoice) {
      d = await _check(d, true);
      if (d.status !== 'pending') return d;
      try { await premku.cancelPay(d.pay_invoice); }
      catch (e: any) {
        if (e.kind !== 'definitive') throw new AppError(502, 'try_again', 'Gagal membatalkan. Coba lagi sebentar lagi.');
        try { if (premku.normPay((await premku.payStatus(d.pay_invoice)).data?.status) === 'paid') return _credit(d); }
        catch { throw new AppError(502, 'try_again', 'Gagal membatalkan. Coba lagi sebentar lagi.'); }
      }
    }
    await db.col('deposits').updateOne({ id: d.id, status: 'pending' }, { $set: { status: 'canceled', updated_at: new Date() } });
    return byId(d.id);
  });
}

async function view(d: Row): Promise<DepositView> {
  return {
    depositNo: d.deposit_no,
    amount: Number(d.amount),
    amountDue: Number(d.amount_due),
    uniqueCode: d.unique_code,
    status: d.status,
    createdAt: d.created_at,
    expiresAt: d.expires_at,
    qr: d.status === 'pending' && d.qr ? (d.qr.startsWith('data:image') ? d.qr : await QRCode.toDataURL(d.qr, { errorCorrectionLevel: 'M', margin: 1, width: 320 })) : null,
  };
}

async function getForUser(user: SessionUser, no: string, force = false): Promise<DepositView | null> {
  const f = await db.col('deposits').findOne({ deposit_no: no, user_id: user.id }, { projection: { id: 1 } });
  return f ? view(await reconcile(f.id, { force })) : null;
}

const listForUser = async (userId: number, limit = 20): Promise<DepositListItem[]> =>
  (await db.col('deposits').findMany({ user_id: userId }, { sort: { id: -1 }, limit })).map((r: Row) => ({
    depositNo: r.deposit_no, amount: Number(r.amount), status: r.status, createdAt: r.created_at,
  }));

async function sweep() {
  const pending = await db.col('deposits').findMany(
    { status: 'pending' },
    { sort: { last_check_at: 1, id: 1 }, limit: 40, projection: { id: 1 } },
  );
  for (const r of pending) await reconcile(r.id).catch((e: any) => log.error('sweep deposit gagal', { id: r.id, msg: e?.message }));
}

export { create, reconcile, cancel, getForUser, listForUser, view, sweep };
