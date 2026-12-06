import type { Row } from '../core/db';
import * as QRCode from 'qrcode';
import type { Account, OrderView, OrderListItem, SessionUser } from '../../shared/types';
import { config } from '../core/config';
import * as db from '../core/db';
import * as premku from './premku';
import * as sec from '../auth/security';
import * as bal from './balance';
import * as products from './products';
import * as log from '../core/logger';
import { PremkuError } from './premku';
import { looksLikeAuthError } from './resilience';
import { AppError, isDup } from '../core/errors';
import { withLock } from '../core/locks';
import * as settings from '../core/settings';
import * as notify from './notify';
import { buildAccountsTxt, accountsFilename } from './export';

const MAX_ATTEMPTS = 15;
const SLOW_MS = 5 * 60e3;
const FRESH_MS = 2000;
const RETRY_MS = 5000;

const byId = async (id: number): Promise<Row> => (await db.col('orders').findOne({ id }))!;
const byNo = (no: string) => db.col('orders').findOne({ order_no: no });

type Method = 'qris' | 'balance';
interface Want { productId: number; qty: number; method: Method }

function reuse(prior: Row, want: Want): Row {
  if (Number(prior.product_id) !== want.productId || prior.qty !== want.qty || prior.pay_method !== want.method) {
    throw new AppError(409, 'idempotency_conflict', 'Permintaan ini sudah dipakai untuk pesanan lain. Muat ulang halaman lalu coba lagi.');
  }
  if (prior.status === 'failed' && !prior.refunded_at && !prior.pay_invoice) {
    throw new AppError(502, 'payment_unavailable', 'Pembayaran QRIS sedang tidak tersedia. Coba lagi sebentar lagi atau bayar pakai saldo.');
  }
  return prior;
}

async function createOrder({ user, productId, qty, method, idemKey }: { user: SessionUser; productId: number; qty: number; method: Method; idemKey: string }): Promise<Row> {
  const want = { productId, qty, method };
  const ordersCol = db.col('orders');
  const fastPrior = await ordersCol.findOne({ user_id: user.id, idem_key: idemKey });
  if (fastPrior) return reuse(fastPrior, want);

  const created = await withLock(`order-idem:${user.id}:${idemKey}`, async () => {
    const prior = await ordersCol.findOne({ user_id: user.id, idem_key: idemKey });
    if (prior) return reuse(prior, want);

    const product = await products.rowById(productId);
    if (!product || !product.premku_id) throw new AppError(404, 'product_not_found', 'Produk tidak ditemukan atau sedang tidak dijual.');
    const sup = premku.health().state;
    if (sup === 'down' || sup === 'auth' || sup === 'unconfigured') {
      throw new AppError(503, 'supplier_down', 'Pengiriman produk sedang tidak aktif atau gangguan supplier. Pesanan belum dibuat dan saldo kamu tidak terpotong. Coba lagi nanti.');
    }
    let stock = product.stock;
    try { stock = await products.liveStock(product); } catch (e: any) { log.warn('stok realtime gagal, pakai cache', { msg: e?.message }); }
    if (stock < qty) throw new AppError(409, 'out_of_stock', stock > 0 ? `Stok tersisa ${stock}.` : 'Stok habis.');
    const unit = Number(product.price);
    if (!(unit > 0)) throw new AppError(409, 'price_unavailable', 'Harga produk belum tersedia.');
    const total = unit * qty;

    const inflight = await ordersCol.countDocuments({ user_id: user.id, status: { $in: ['paid', 'processing'] } });
    if (inflight >= 10) throw new AppError(429, 'too_many_inflight', 'Masih ada beberapa pesananmu yang sedang diproses. Tunggu sampai selesai sebelum memesan lagi.');
    if (method === 'qris') {
      const n = await ordersCol.countDocuments({ user_id: user.id, status: 'pending', created_at: { $gt: new Date(Date.now() - 3600e3) } });
      if (n >= 5) throw new AppError(429, 'too_many_pending', 'Masih ada beberapa pesanan menunggu bayar. Selesaikan atau batalkan dulu.');
    }

    let orderNo: string | null = null;
    let reusedOrder: Row | null = null;
    const now = new Date();
    for (let i = 0; i < 4 && !orderNo && !reusedOrder; i++) {
      const no = sec.newNo('PT');
      const baseDoc = {
        order_no: no,
        user_id: user.id,
        product_id: product.id,
        product_name: product.name,
        qty,
        unit_price: unit,
        total,
        pay_method: method,
        status: method === 'balance' ? 'paid' : 'pending',
        idem_key: idemKey,
        premku_ref: no,
        premku_invoice: null,
        pay_invoice: null,
        pay_qr: null,
        pay_unique: null,
        amount_due: total,
        expires_at: null,
        last_check_at: null,
        paid_at: method === 'balance' ? now : null,
        completed_at: null,
        refunded_at: null,
        accounts_enc: null,
        fail_reason: null,
        attempts: 0,
        notified_at: null,
        notify_tries: 0,
        created_at: now,
        updated_at: now,
      };
      try {
        if (method === 'balance') {
          await db.tx(async (t) => {
            const existing = await t.col('orders').findOne({ user_id: user.id, idem_key: idemKey });
            if (existing) { reusedOrder = reuse(existing, want); return; }
            await bal.apply(t, { userId: user.id, amount: -total, type: 'purchase', refType: 'order', refId: no, note: `Pembelian ${product.name}`.slice(0, 160) });
            const oid = await t.nextSeq('orders');
            await t.col('orders').insertOne({ id: oid, ...baseDoc });
          });
        } else {
          const oid = await db.nextSeq('orders');
          await ordersCol.insertOne({ id: oid, ...baseDoc });
        }
        if (!reusedOrder) orderNo = no;
      } catch (e) {
        if (isDup(e, 'uq_orders_idem')) return reuse((await ordersCol.findOne({ user_id: user.id, idem_key: idemKey }))!, want);
        if (e instanceof AppError && e.code === 'insufficient_balance') {
          const winner = await ordersCol.findOne({ user_id: user.id, idem_key: idemKey });
          if (winner) return reuse(winner, want);
        }
        if (isDup(e, 'uq_orders_no') || isDup(e, 'uq_orders_ref')) continue;
        throw e;
      }
    }
    if (reusedOrder) return reusedOrder;
    if (!orderNo) throw new AppError(500, 'server_error', 'Gagal membuat nomor pesanan. Coba lagi.');
    return (await byNo(orderNo))!;
  });

  if (method === 'qris') return ensurePayment(created);
  if (created.status === 'paid' || created.status === 'processing') {
    if (config.isVercel) {
      await Promise.race([
        reconcile(created.id).catch((e: any) => log.error('fulfill awal gagal', { order: created.order_no, msg: e?.message })),
        new Promise<void>((r) => setTimeout(r, 8000)),
      ]);
      return (await byNo(created.order_no)) || created;
    }
    setImmediate(() => reconcile(created.id).catch((e: any) => log.error('fulfill awal gagal', { order: created.order_no, msg: e?.message })));
  }
  return created;
}

async function _ensurePayment(o: Row) {
  if (o.status !== 'pending' || o.pay_method !== 'qris' || o.pay_invoice) return o;
  const fail = async (why: string) => {
    await db.col('orders').updateOne(
      { id: o.id, status: 'pending', $or: [{ pay_invoice: null }, { pay_invoice: { $exists: false } }] },
      { $set: { status: 'failed', fail_reason: `QRIS: ${why}`.slice(0, 250), updated_at: new Date() } },
    );
    throw new AppError(502, 'payment_unavailable', 'Pembayaran QRIS sedang tidak tersedia. Coba lagi sebentar lagi atau bayar pakai saldo.');
  };
  let r;
  try { r = await premku.pay(Number(o.total)); } catch (e: any) { return fail(e.message); }
  const total = Number(o.total);
  const pr = premku.parsePay(r, total);
  if (!pr.ok) {
    log.warn('respons QRIS order Premku tidak valid', { order: o.order_no, problems: pr.problems.join('; '), shape: pr.shape });
    if (pr.invoice) premku.cancelPay(pr.invoice).catch(() => {});
    return fail(`respons tidak valid: ${pr.problems.join('; ')}`);
  }
  const d = { invoice: pr.invoice, qr_raw: pr.qr };
  const due = pr.due;
  const uniq = pr.kode;
  try {
    await db.col('orders').updateOne(
      { id: o.id, status: 'pending', $or: [{ pay_invoice: null }, { pay_invoice: { $exists: false } }] },
      {
        $set: {
          pay_invoice: String(d.invoice).slice(0, 64),
          pay_qr: d.qr_raw.startsWith('data:image') ? d.qr_raw.slice(0, 60000) : d.qr_raw.slice(0, 2000),
          pay_unique: uniq,
          amount_due: due,
          expires_at: new Date(Date.now() + config.orderTtlMin * 60e3),
          updated_at: new Date(),
        },
      },
    );
  } catch (e) {
    if (isDup(e, 'uq_orders_pay_invoice')) return fail('invoice pembayaran ganda dari supplier');
    throw e;
  }
  return byId(o.id);
}
const ensurePayment = (o: Row) => withLock(`order:${o.id}`, async () => _ensurePayment(await byId(o.id)));

async function _markPaid(o: Row) {
  await db.col('orders').updateOne({ id: o.id, status: 'pending' }, { $set: { status: 'paid', paid_at: new Date(), updated_at: new Date() } });
  return byId(o.id);
}

async function _checkPayment(o: Row, force?: boolean): Promise<Row> {
  const expired = o.expires_at && new Date(o.expires_at) <= new Date();
  const fresh = o.last_check_at && Date.now() - new Date(o.last_check_at).getTime() < FRESH_MS;
  if (!force && fresh && !expired) return o;
  let st;
  try { st = premku.normPay((await premku.payStatus(o.pay_invoice)).data?.status); }
  catch (e: any) { log.warn('cek pembayaran gagal', { order: o.order_no, msg: e?.message }); return o; }
  await db.col('orders').updateOne({ id: o.id }, { $set: { last_check_at: new Date() } });
  if (st === 'paid') return _markPaid(o);
  if (st === 'canceled' || st === 'expired') {
    await db.col('orders').updateOne({ id: o.id, status: 'pending' }, { $set: { status: st === 'canceled' ? 'canceled' : 'expired', updated_at: new Date() } });
    return byId(o.id);
  }
  if (expired) {
    try { await premku.cancelPay(o.pay_invoice); }
    catch {
      try { if (premku.normPay((await premku.payStatus(o.pay_invoice)).data?.status) === 'paid') return _markPaid(o); }
      catch { return o; }
    }
    await db.col('orders').updateOne({ id: o.id, status: 'pending' }, { $set: { status: 'expired', updated_at: new Date() } });
    return byId(o.id);
  }
  return o;
}

async function _complete(id: number, invoice: unknown, accounts: Account[]): Promise<boolean> {
  const now = new Date();
  const r = await db.col('orders').updateOne(
    { id, status: { $in: ['paid', 'processing'] } },
    {
      $set: {
        status: 'success',
        premku_invoice: invoice ? String(invoice).slice(0, 64) : null,
        accounts_enc: sec.encrypt(accounts),
        completed_at: now,
        fail_reason: null,
        updated_at: now,
      },
    },
  );
  if (r.matchedCount === 1) {
    await notify.queue(id);
    return true;
  }
  return false;
}

async function _refund(o: Row, reason: string) {
  await db.tx(async (t) => {
    const now = new Date();
    const r = await t.col('orders').updateOne(
      { id: o.id, status: { $in: ['paid', 'processing'] }, $or: [{ refunded_at: null }, { refunded_at: { $exists: false } }] },
      { $set: { status: 'failed', fail_reason: String(reason).slice(0, 250), refunded_at: now, updated_at: now } },
    );
    if (r.matchedCount === 1) {
      await bal.apply(t, { userId: o.user_id, amount: Number(o.total), type: 'refund', refType: 'order', refId: o.order_no, note: `Refund ${o.order_no}` });
    }
  });
  return byId(o.id);
}

async function _fulfill(o: Row) {
  if (!['paid', 'processing'].includes(o.status)) return o;
  if (o.status === 'processing' && o.last_check_at && Date.now() - new Date(o.last_check_at).getTime() < RETRY_MS) return o;
  if (o.attempts >= MAX_ATTEMPTS && o.last_check_at && Date.now() - new Date(o.last_check_at).getTime() < SLOW_MS) return o;
  const p = await db.col('products').findOne({ id: o.product_id }, { projection: { premku_id: 1 } });
  if (!p || !p.premku_id) return _refund(o, 'Produk tidak terhubung ke supplier');
  if (!premku.available()) {
    if (o.status === 'paid') await db.col('orders').updateOne({ id: o.id, status: 'paid' }, { $set: { status: 'processing', updated_at: new Date() } });
    return byId(o.id);
  }
  await db.col('orders').updateOne(
    { id: o.id, status: { $in: ['paid', 'processing'] } },
    { $set: { status: 'processing', last_check_at: new Date(), updated_at: new Date() }, $inc: { attempts: 1 } },
  );
  try {
    const r = await premku.order({ product_id: p.premku_id, qty: o.qty, ref_id: o.premku_ref });
    const d = (r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {}) as Record<string, any>;
    const gotInvoice = d.invoice || (r as Record<string, any>).invoice;
    if (gotInvoice) {
      await db.col('orders').updateOne(
        { id: o.id, $or: [{ premku_invoice: null }, { premku_invoice: { $exists: false } }] },
        { $set: { premku_invoice: String(gotInvoice).slice(0, 64) } },
      );
    }
    let accounts = premku.extractAccounts(r);
    const invoice = gotInvoice || o.premku_invoice;
    if (!accounts.length && invoice) {
      try {
        const st = await premku.status(String(invoice));
        accounts = premku.extractAccounts(st);
        if (!accounts.length) log.warn('status Premku tanpa akun', { order: o.order_no, status: String(st.status || '').slice(0, 30), shape: premku.shapeOf(st) });
      } catch (e: any) { log.warn('cek status Premku gagal', { order: o.order_no, msg: e?.message }); }
    }
    if (!accounts.length) {
      log.warn('respons order Premku tanpa akun yang bisa dibaca', { order: o.order_no, status: String(d.status || '').slice(0, 30), shape: premku.shapeOf(r) });
      throw new PremkuError('ambiguous', 'akun kosong');
    }
    if (accounts.length < o.qty) {
      log.warn('jumlah akun kurang dari qty, pesanan ditahan untuk dicek admin', { order: o.order_no, got: accounts.length, qty: o.qty });
      await db.col('orders').updateOne(
        { id: o.id, status: 'processing' },
        { $set: { fail_reason: `Akun diterima ${accounts.length} dari ${o.qty}: perlu dicek admin`, updated_at: new Date() } },
      );
      throw new PremkuError('ambiguous', 'jumlah akun kurang dari qty');
    }
    await _complete(o.id, invoice, accounts);
  } catch (e: any) {
    if (e instanceof PremkuError && e.kind === 'definitive' && !looksLikeAuthError(e.message)) return _refund(await byId(o.id), e.message);
    log.warn('pengiriman tertunda, akan dicoba lagi', { order: o.order_no, msg: e?.message });
    if (o.attempts + 1 >= MAX_ATTEMPTS) await db.col('orders').updateOne({ id: o.id }, { $set: { fail_reason: 'Perlu dicek admin', updated_at: new Date() } });
  }
  return byId(o.id);
}

function reconcile(id: number, { force = false } = {}) {
  return withLock(`order:${id}`, async () => {
    let o = await byId(id);
    if (!o) return null;
    if (o.status === 'pending' && o.pay_method === 'qris') {
      if (!o.pay_invoice) {
        if (Date.now() - new Date(o.created_at).getTime() > 60e3) {
          await db.col('orders').updateOne(
            { id: o.id, status: 'pending', $or: [{ pay_invoice: null }, { pay_invoice: { $exists: false } }] },
            { $set: { status: 'failed', fail_reason: 'QRIS tidak sempat dibuat', updated_at: new Date() } },
          );
          o = await byId(id);
        }
        return o;
      }
      o = await _checkPayment(o, force);
    }
    if (o && (o.status === 'paid' || o.status === 'processing')) o = await _fulfill(o);
    return o;
  });
}

async function cancelOrder(user: SessionUser, orderNo: string): Promise<Row> {
  const f = await db.col('orders').findOne({ order_no: orderNo, user_id: user.id }, { projection: { id: 1 } });
  if (!f) throw new AppError(404, 'not_found', 'Pesanan tidak ditemukan.');
  return withLock(`order:${f.id}`, async () => {
    let o = await byId(f.id);
    if (o.status !== 'pending') throw new AppError(409, 'not_cancelable', 'Pesanan ini sudah tidak bisa dibatalkan.');
    if (o.pay_invoice) {
      o = await _checkPayment(o, true);
      if (o.status !== 'pending') return o.status === 'paid' ? _fulfill(o) : o;
      try { await premku.cancelPay(o.pay_invoice); }
      catch (e: any) {
        if (e.kind !== 'definitive') throw new AppError(502, 'try_again', 'Gagal membatalkan. Coba lagi sebentar lagi.');
        try { if (premku.normPay((await premku.payStatus(o.pay_invoice)).data?.status) === 'paid') return _fulfill(await _markPaid(o)); }
        catch { throw new AppError(502, 'try_again', 'Gagal membatalkan. Coba lagi sebentar lagi.'); }
      }
    }
    await db.col('orders').updateOne({ id: o.id, status: 'pending' }, { $set: { status: 'canceled', updated_at: new Date() } });
    return byId(o.id);
  });
}

async function applyWebhookSuccess({ refId, invoice, qty, accounts }: { refId: string; invoice: unknown; qty: number; accounts: Account[] }): Promise<'unknown' | 'noop' | 'mismatch' | 'completed' | 'conflict'> {
  const f = await db.col('orders').findOne({ premku_ref: String(refId).slice(0, 40) }, { projection: { id: 1 } });
  if (!f) return 'unknown';
  return withLock(`order:${f.id}`, async () => {
    const o = await byId(f.id);
    if (o.status === 'success') return 'noop';
    if (accounts.length < o.qty || o.qty !== qty || !accounts.length) return 'mismatch';
    if (o.status === 'paid' || o.status === 'processing') return (await _complete(o.id, invoice, accounts)) ? 'completed' : 'noop';
    return 'conflict';
  });
}

async function view(o: Row): Promise<OrderView> {
  const out: OrderView = {
    orderNo: o.order_no, product: o.product_name, qty: o.qty, unitPrice: Number(o.unit_price), total: Number(o.total), method: o.pay_method, status: o.status,
    createdAt: o.created_at, expiresAt: o.expires_at, amountDue: Number(o.amount_due), uniqueCode: o.pay_unique, paidAt: o.paid_at, completedAt: o.completed_at,
    refunded: Boolean(o.refunded_at), qr: null, accounts: null, note: null,
  };
  if (o.status === 'pending' && o.pay_qr) out.qr = o.pay_qr.startsWith('data:image') ? o.pay_qr : await QRCode.toDataURL(o.pay_qr, { errorCorrectionLevel: 'M', margin: 1, width: 320 });
  if (o.status === 'success') out.accounts = sec.decrypt(o.accounts_enc) || [];
  if (o.status === 'processing' || o.status === 'paid') out.note = 'Pembayaran diterima. Produk sedang disiapkan, halaman ini akan diperbarui otomatis.';
  if (o.status === 'failed') out.note = o.refunded_at ? 'Pesanan gagal diproses. Dananya sudah dikembalikan ke saldo kamu.' : 'Pesanan gagal dibuat. Tidak ada dana yang terpotong.';
  if ((o.status === 'processing' || o.status === 'paid') && premku.health().state !== 'ok') out.note = 'Pembayaran diterima. Pengiriman tertunda karena gangguan di supplier; pesananmu dicoba ulang otomatis dan dana kamu aman.';
  if (o.status === 'processing' && o.attempts >= MAX_ATTEMPTS) out.note = 'Pesanan sedang dicek admin. Dana kamu aman dan tidak akan hilang.';
  return out;
}

async function getForUser(user: SessionUser, orderNo: string, force = false): Promise<OrderView | null> {
  const f = await db.col('orders').findOne({ order_no: orderNo, user_id: user.id }, { projection: { id: 1, status: 1 } });
  if (!f) return null;
  const o = ['pending', 'paid', 'processing'].includes(f.status) ? await reconcile(f.id, { force: force && f.status === 'pending' }) : await byId(f.id);
  return view(o!);
}

const listForUser = async (userId: number, limit = 50): Promise<OrderListItem[]> =>
  (await db.col('orders').findMany({ user_id: userId }, { sort: { id: -1 }, limit })).map((r: Row) => ({
    orderNo: r.order_no, product: r.product_name, qty: r.qty, total: Number(r.total), status: r.status, createdAt: r.created_at,
  }));

const STATUS_SET = new Set(['pending', 'paid', 'processing', 'success', 'failed', 'canceled', 'expired']);
async function listPage(userId: number, { status = '', q = '', page = 1, limit = 15 }: { status?: string; q?: string; page?: number; limit?: number } = {}) {
  const filter: Record<string, any> = { user_id: userId };
  if (STATUS_SET.has(status)) filter.status = status;
  const term = q.trim().slice(0, 60);
  if (term) {
    const rx = { $regex: sec.escapeRegex(term), $options: 'i' };
    filter.$or = [{ order_no: rx }, { product_name: rx }];
  }
  const per = Math.min(50, Math.max(1, limit | 0));
  const col = db.col('orders');
  const [total, grp] = await Promise.all([
    col.countDocuments(filter),
    col.aggregate([{ $match: { user_id: userId } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const pages = Math.max(1, Math.ceil(total / per));
  const pg = Math.min(Math.max(1, page | 0), pages);
  const rows = await col.findMany(filter, { sort: { id: -1 }, skip: (pg - 1) * per, limit: per });
  const counts: Record<string, number> = { all: 0 };
  for (const r of grp) { counts[String(r._id)] = Number(r.n); counts.all += Number(r.n); }
  const items: OrderListItem[] = rows.map((r: Row) => ({
    orderNo: r.order_no, product: r.product_name, qty: r.qty, total: Number(r.total), status: r.status, createdAt: r.created_at,
  }));
  return { items, total, pages, page: pg, counts };
}

async function exportTxt(user: SessionUser, orderNo: string): Promise<{ filename: string; text: string }> {
  const o = await db.col('orders').findOne({ order_no: orderNo, user_id: user.id });
  if (!o) throw new AppError(404, 'not_found', 'Pesanan tidak ditemukan.');
  if (o.status !== 'success') throw new AppError(409, 'not_ready', 'Akun baru bisa diunduh setelah pesanan selesai.');
  const accounts = sec.decrypt(o.accounts_enc) as Account[] | null;
  if (!accounts || !accounts.length) throw new AppError(409, 'no_accounts', 'Data akun tidak tersedia. Hubungi admin.');
  const s = await settings.get();
  return {
    filename: accountsFilename(o.order_no),
    text: buildAccountsTxt({ siteName: s.site_name, orderNo: o.order_no, product: o.product_name, qty: o.qty, completedAt: o.completed_at, accounts }),
  };
}

async function sweep() {
  const col = db.col('orders');
  const pending = await col.findMany(
    { status: 'pending', pay_method: 'qris' },
    { sort: { last_check_at: 1, id: 1 }, limit: 40, projection: { id: 1 } },
  );
  for (const r of pending) await reconcile(r.id).catch((e: any) => log.error('sweep pending gagal', { id: r.id, msg: e?.message }));

  const fastCutoff = new Date(Date.now() - 20e3);
  const slowCutoff = new Date(Date.now() - SLOW_MS);
  const inflight = await col.findMany(
    {
      status: { $in: ['paid', 'processing'] },
      $or: [
        { last_check_at: null },
        { last_check_at: { $exists: false } },
        { attempts: { $lt: MAX_ATTEMPTS }, last_check_at: { $lt: fastCutoff } },
        { attempts: { $gte: MAX_ATTEMPTS }, last_check_at: { $lt: slowCutoff } },
      ],
    },
    { sort: { id: 1 }, limit: 40, projection: { id: 1 } },
  );
  for (const r of inflight) await reconcile(r.id).catch((e: any) => log.error('sweep proses gagal', { id: r.id, msg: e?.message }));
}

async function adminRetry(orderNo: string): Promise<Row> {
  const o = await byNo(orderNo);
  if (!o || !['paid', 'processing'].includes(o.status)) throw new AppError(409, 'not_retryable', 'Pesanan tidak bisa dicoba ulang.');
  await db.col('orders').updateOne({ id: o.id }, { $set: { attempts: 0, last_check_at: null, fail_reason: null, updated_at: new Date() } });
  return (await reconcile(o.id, { force: true }))!;
}

async function adminRefund(orderNo: string) {
  const o = await byNo(orderNo);
  if (!o || !['paid', 'processing'].includes(o.status)) throw new AppError(409, 'not_refundable', 'Pesanan tidak bisa di-refund.');
  return withLock(`order:${o.id}`, async () => _refund(await byId(o.id), 'Refund manual oleh admin'));
}

export { createOrder, reconcile, cancelOrder, applyWebhookSuccess, getForUser, listForUser, listPage, exportTxt, view, sweep, adminRetry, adminRefund, byNo, MAX_ATTEMPTS };
