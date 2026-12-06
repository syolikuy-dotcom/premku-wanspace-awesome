import * as db from '../core/db';
import * as mailer from '../auth/mailer';
import * as settings from '../core/settings';
import * as log from '../core/logger';
import { config } from '../core/config';

const MAX_TRIES = 3;
type Result = 'sent' | 'skipped' | 'failed' | 'noop';

async function sendOrderConfirmation(orderId: number): Promise<Result> {
  if (!mailer.smtpEnabled()) return 'skipped';
  const ordersCol = db.col('orders');
  const claimed = await ordersCol.updateOne(
    { id: orderId, status: 'success', $or: [{ notified_at: null }, { notified_at: { $exists: false } }], notify_tries: { $lt: MAX_TRIES } },
    { $set: { notified_at: new Date() } },
  );
  if (claimed.matchedCount !== 1) return 'noop';
  let no = String(orderId);
  try {
    const o = await ordersCol.findOne({ id: orderId });
    if (!o) return 'noop';
    const u = await db.col('users').findOne({ id: Number(o.user_id) }, { projection: { email: 1, name: 1 } });
    if (!u) return 'noop';
    no = o.order_no;
    const s = await settings.get();
    const sent = await mailer.sendOrderConfirmation({
      to: u.email,
      name: u.name,
      siteName: s.site_name,
      orderNo: o.order_no,
      product: o.product_name,
      qty: o.qty,
      total: Number(o.total),
      method: o.pay_method,
      completedAt: o.completed_at,
    });
    if (!sent) throw new Error('SMTP tidak aktif');
    return 'sent';
  } catch (e: any) {
    await ordersCol.updateOne({ id: orderId }, { $set: { notified_at: null, updated_at: new Date() }, $inc: { notify_tries: 1 } }).catch(() => {});
    log.warn('email konfirmasi pesanan gagal', { order: no, msg: e?.message });
    return 'failed';
  }
}

async function queue(orderId: number): Promise<void> {
  if (!mailer.smtpEnabled()) return;
  const run = () => sendOrderConfirmation(orderId).catch((e: any) => log.error('notify error', { msg: e?.message }));
  if (config.isVercel) {
    await Promise.race([run(), new Promise<void>((r) => setTimeout(r, 4000))]);
    return;
  }
  setImmediate(() => { void run(); });
}

async function sweep(): Promise<void> {
  if (!mailer.smtpEnabled()) return;
  const rows = await db.col('orders').findMany(
    {
      status: 'success',
      $or: [{ notified_at: null }, { notified_at: { $exists: false } }],
      notify_tries: { $lt: MAX_TRIES },
      completed_at: { $gt: new Date(Date.now() - 2 * 3600e3) },
      $and: [{ $or: [{ notify_tries: 0 }, { updated_at: { $lt: new Date(Date.now() - 120e3) } }] }],
    },
    { sort: { id: 1 }, limit: 20, projection: { id: 1 } },
  );
  for (const r of rows) await sendOrderConfirmation(r.id);
}

export { sendOrderConfirmation, queue, sweep, MAX_TRIES };
