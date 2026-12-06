import type { DbSession } from '../core/db';
import { AppError, isDup } from '../core/errors';

export interface LedgerEntry {
  userId: number;
  amount: number;
  type: string;
  refType: string;
  refId: string | number;
  note?: string | null;
}

async function apply(
  t: DbSession,
  { userId, amount, type, refType, refId, note }: LedgerEntry,
): Promise<{ applied: boolean; balance: number }> {
  const users = t.col('users');
  const ledger = t.col('ledger');
  const u = await users.findOne({ id: userId });
  if (!u) throw new AppError(404, 'user_not_found', 'Pengguna tidak ditemukan.');
  const curBal = Number(u.balance || 0);
  const after = curBal + amount;
  if (after < 0) throw new AppError(402, 'insufficient_balance', 'Saldo tidak cukup. Deposit dulu.');

  const lid = await t.nextSeq('ledger');
  const refStr = String(refId);
  try {
    await ledger.insertOne({
      id: lid,
      user_id: userId,
      type,
      amount,
      balance_after: after,
      ref_type: refType,
      ref_id: refStr,
      note: note ? String(note).slice(0, 160) : null,
      created_at: new Date(),
    });
  } catch (e) {
    if (isDup(e)) return { applied: false, balance: curBal };
    throw e;
  }

  const filter = amount < 0 ? { id: userId, balance: { $gte: -amount } } : { id: userId };
  const upd = await users.updateOne(filter, { $inc: { balance: amount } });
  if (upd.matchedCount !== 1) {
    await ledger.deleteOne({ id: lid }).catch(() => {});
    throw new AppError(402, 'insufficient_balance', 'Saldo tidak cukup. Deposit dulu.');
  }
  const latest = await users.findOne({ id: userId });
  return { applied: true, balance: Number(latest ? latest.balance : after) };
}

export { apply };
