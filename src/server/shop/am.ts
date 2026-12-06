import type { Row } from '../core/db';
import * as db from '../core/db';
import * as premku from './premku';
import * as sec from '../auth/security';
import * as bal from './balance';
import * as settings from '../core/settings';
import * as log from '../core/logger';
import { PremkuError } from './premku';
import type { AmView, SessionUser } from '../../shared/types';
import { AppError, isDup } from '../core/errors';
import { withLock } from '../core/locks';

const byNo = (no: string) => db.col('am_orders').findOne({ order_no: no });
const byId = async (id: number): Promise<Row> => (await db.col('am_orders').findOne({ id }))!;

async function _refund(o: Row, reason: string, toStatus = 'failed') {
  await db.tx(async (t) => {
    const now = new Date();
    const r = await t.col('am_orders').updateOne(
      { id: o.id, status: { $in: ['processing', 'pending_verify', 'review'] }, $or: [{ refunded_at: null }, { refunded_at: { $exists: false } }] },
      { $set: { status: toStatus, fail_reason: String(reason).slice(0, 250), refunded_at: now, updated_at: now } },
    );
    if (r.matchedCount === 1) {
      await bal.apply(t, { userId: o.user_id, amount: Number(o.total), type: 'refund', refType: 'am', refId: o.order_no, note: `Refund ${o.order_no}` });
    }
  });
  return byId(o.id);
}

type Kind = 'single' | 'bulk';
async function _create({ user, kind, email, qty, idemKey }: { user: SessionUser; kind: Kind; email: string | null; qty: number; idemKey: string }): Promise<{ order: Row; fresh: boolean }> {
  const reuse = (p: Row) => {
    if (p.kind !== kind || p.qty !== qty || (p.email || null) !== (email || null)) {
      throw new AppError(409, 'idempotency_conflict', 'Permintaan ini sudah dipakai untuk pesanan lain. Muat ulang halaman.');
    }
    return p;
  };
  const col = db.col('am_orders');
  const fastPrior = await col.findOne({ user_id: user.id, idem_key: idemKey });
  if (fastPrior) return { order: reuse(fastPrior), fresh: false };

  return withLock(`am-idem:${user.id}:${idemKey}`, async () => {
    const prior = await col.findOne({ user_id: user.id, idem_key: idemKey });
    if (prior) return { order: reuse(prior), fresh: false };
    const s = await settings.get();
    const unit = s.am_price;
    const total = unit * qty;
    if (kind === 'single') {
      const n = await col.countDocuments({ user_id: user.id, kind: 'single', status: { $in: ['processing', 'pending_verify'] } });
      if (n >= 5) throw new AppError(429, 'too_many_pending', 'Masih ada pesanan yang belum diverifikasi. Verifikasi atau batalkan dulu.');
    }
    const now = new Date();
    for (let i = 0; i < 4; i++) {
      const no = sec.newNo('AM');
      try {
        let reusedOrder: Row | null = null;
        await db.tx(async (t) => {
          const existing = await t.col('am_orders').findOne({ user_id: user.id, idem_key: idemKey });
          if (existing) { reusedOrder = reuse(existing); return; }
          await bal.apply(t, { userId: user.id, amount: -total, type: 'am', refType: 'am', refId: no, note: kind === 'single' ? 'Order AM eceran' : `Order AM bulk x${qty}` });
          const aid = await t.nextSeq('am_orders');
          await t.col('am_orders').insertOne({
            id: aid,
            order_no: no,
            user_id: user.id,
            kind,
            email: email || null,
            qty,
            unit_price: unit,
            total,
            status: 'processing',
            idem_key: idemKey,
            premku_invoice: null,
            result_enc: null,
            fail_reason: null,
            attempts: 0,
            refunded_at: null,
            created_at: now,
            updated_at: now,
          });
        });
        if (reusedOrder) return { order: reusedOrder, fresh: false };
        return { order: (await byNo(no))!, fresh: true };
      } catch (e) {
        if (isDup(e, 'uq_am_idem')) return { order: reuse((await col.findOne({ user_id: user.id, idem_key: idemKey }))!), fresh: false };
        if (e instanceof AppError && e.code === 'insufficient_balance') {
          const winner = await col.findOne({ user_id: user.id, idem_key: idemKey });
          if (winner) return { order: reuse(winner), fresh: false };
        }
        if (isDup(e, 'uq_am_no')) continue;
        throw e;
      }
    }
    throw new AppError(500, 'server_error', 'Gagal membuat nomor pesanan. Coba lagi.');
  });
}

const runSingle = (id: number) => withLock(`am:${id}`, async () => {
  const o = await byId(id);
  if (!o || o.status !== 'processing') return o;
  try {
    const r = await premku.am('buy_single', { email: o.email });
    const inv = r.invoice || (r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? (r.data as Record<string, any>).invoice : undefined);
    if (!inv) throw new PremkuError('ambiguous', 'invoice kosong');
    await db.col('am_orders').updateOne(
      { id: o.id, status: 'processing' },
      { $set: { status: 'pending_verify', premku_invoice: String(inv).slice(0, 64), updated_at: new Date() } },
    );
  } catch (e: any) {
    if (e instanceof PremkuError && e.kind === 'definitive') return _refund(o, e.message);
    log.warn('AM single tidak pasti', { order: o.order_no, msg: e?.message });
    await db.col('am_orders').updateOne(
      { id: o.id, status: 'processing' },
      { $set: { status: 'review', fail_reason: `Perlu dicek admin: ${e?.message}`.slice(0, 250), updated_at: new Date() } },
    );
  }
  return byId(id);
});

async function buySingle({ user, email, idemKey }: { user: SessionUser; email: string; idemKey: string }): Promise<Row> {
  const { order, fresh } = await _create({ user, kind: 'single', email, qty: 1, idemKey });
  return fresh ? runSingle(order.id) : order;
}

async function _owned(user: SessionUser, no: string, status: string): Promise<Row> {
  const o = await db.col('am_orders').findOne({ order_no: no, user_id: user.id });
  if (!o) throw new AppError(404, 'not_found', 'Pesanan tidak ditemukan.');
  if (o.kind !== 'single' || o.status !== status) throw new AppError(409, 'bad_state', 'Pesanan ini tidak bisa diproses di tahap ini.');
  return o;
}

const upstream = (e: unknown): AppError => {
  if (e instanceof PremkuError && e.kind === 'definitive') return new AppError(422, 'am_rejected', e.message || 'Permintaan ditolak.');
  return new AppError(502, 'try_again', 'Server AM sedang sibuk. Coba lagi sebentar lagi.');
};

async function verify({ user, orderNo, link }: { user: SessionUser; orderNo: string; link: string }): Promise<Row> {
  const f = await _owned(user, orderNo, 'pending_verify');
  return withLock(`am:${f.id}`, async () => {
    const o = await byId(f.id);
    if (o.status !== 'pending_verify') throw new AppError(409, 'bad_state', 'Pesanan ini sudah diproses.');
    try { await premku.am('verify_single', { invoice: o.premku_invoice, email: o.email, link }); } catch (e) { throw upstream(e); }
    await db.col('am_orders').updateOne({ id: o.id, status: 'pending_verify' }, { $set: { status: 'success', updated_at: new Date() } });
    return byId(o.id);
  });
}

async function cancel({ user, orderNo }: { user: SessionUser; orderNo: string }): Promise<Row> {
  const f = await _owned(user, orderNo, 'pending_verify');
  return withLock(`am:${f.id}`, async () => {
    const o = await byId(f.id);
    if (o.status !== 'pending_verify') throw new AppError(409, 'bad_state', 'Pesanan ini sudah diproses.');
    try { await premku.am('cancel_single', { invoice: o.premku_invoice }); } catch (e) { throw upstream(e); }
    return _refund(o, 'Dibatalkan pengguna', 'canceled');
  });
}

const runBulk = (id: number) => withLock(`am:${id}`, async () => {
  const o = await byId(id);
  if (!o || o.status !== 'processing' || o.kind !== 'bulk') return o;
  await db.col('am_orders').updateOne({ id: o.id }, { $inc: { attempts: 1 }, $set: { updated_at: new Date() } });
  try {
    const r = await premku.am('buy_bulk', { qty: o.qty, ref_id: o.order_no });
    const rawList = Array.isArray(r.data)
      ? r.data
      : r.data && typeof r.data === 'object' && Array.isArray((r.data as Record<string, any>).data)
        ? (r.data as Record<string, any>).data
        : [];
    const inv = r.invoice || (r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? (r.data as Record<string, any>).invoice : undefined);
    const rows = rawList.slice(0, 200)
      .map((x: Row) => ({ email: String(x.email || '').slice(0, 190), link: String(x.link || '').slice(0, 600) }))
      .filter((x: Row) => x.email);
    if (!rows.length) throw new PremkuError('ambiguous', 'hasil kosong');
    await db.col('am_orders').updateOne(
      { id: o.id, status: 'processing' },
      {
        $set: {
          status: 'success',
          premku_invoice: inv ? String(inv).slice(0, 64) : null,
          result_enc: sec.encrypt(rows),
          updated_at: new Date(),
        },
      },
    );
  } catch (e: any) {
    if (e instanceof PremkuError && e.kind === 'definitive') return _refund(o, e.message);
    log.warn('AM bulk tertunda', { order: o.order_no, msg: e?.message });
    if (o.attempts + 1 >= 8) {
      await db.col('am_orders').updateOne(
        { id: o.id, status: 'processing' },
        { $set: { status: 'review', fail_reason: 'Perlu dicek admin', updated_at: new Date() } },
      );
    }
  }
  return byId(id);
});

async function buyBulk({ user, qty, idemKey }: { user: SessionUser; qty: number; idemKey: string }): Promise<Row> {
  const { order, fresh } = await _create({ user, kind: 'bulk', email: null, qty, idemKey });
  return fresh ? runBulk(order.id) : order;
}

const toView = (o: Row): AmView => ({
  orderNo: o.order_no,
  kind: o.kind,
  email: o.email,
  qty: o.qty,
  total: Number(o.total),
  status: o.status,
  createdAt: o.created_at,
  refunded: Boolean(o.refunded_at),
  results: o.kind === 'bulk' && o.status === 'success' ? sec.decrypt(o.result_enc) || [] : null,
});

const listForUser = async (userId: number, limit = 30): Promise<AmView[]> =>
  (await db.col('am_orders').findMany({ user_id: userId }, { sort: { id: -1 }, limit })).map(toView);

async function sweep() {
  const rows = await db.col('am_orders').findMany(
    { status: 'processing', kind: 'bulk', updated_at: { $lt: new Date(Date.now() - 20e3) } },
    { sort: { id: 1 }, limit: 20, projection: { id: 1 } },
  );
  for (const r of rows) await runBulk(r.id).catch((e: any) => log.error('sweep AM gagal', { id: r.id, msg: e?.message }));
}

async function adminRefund(orderNo: string) {
  const o = await byNo(orderNo);
  if (!o || !['review', 'processing'].includes(o.status)) throw new AppError(409, 'not_refundable', 'Pesanan tidak bisa di-refund.');
  return withLock(`am:${o.id}`, async () => {
    const cur = await byId(o.id);
    if (!['review', 'processing'].includes(cur.status)) throw new AppError(409, 'not_refundable', 'Pesanan tidak bisa di-refund.');
    return _refund(cur, 'Refund manual oleh admin');
  });
}

export { buySingle, buyBulk, verify, cancel, listForUser, sweep, adminRefund, toView };
