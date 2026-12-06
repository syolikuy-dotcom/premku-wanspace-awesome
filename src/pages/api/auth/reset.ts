import { route } from '@/server/http/api';
import * as db from '@/server/core/db';
import * as sec from '@/server/auth/security';
import { lim } from '@/server/http/limits';
import { audit } from '@/server/core/audit';
import { ok } from '@/server/http/http';
import { AppError } from '@/server/core/errors';
import { schemas } from '@/server/http/validate';

export const config = { api: { bodyParser: false } };

export default route({ method: 'POST', limits: [lim.forgot] }, async (req, res) => {
  const d = schemas.reset.parse(req.body);
  const hash = await sec.hashPassword(d.password);
  const done = await db.tx(async (t) => {
    const now = new Date();
    const resets = t.col('password_resets');
    const row = await resets.findOne({
      token_hash: sec.sha256(d.token),
      used_at: null,
      expires_at: { $gt: now },
    });
    if (!row) return false;
    const claimed = await resets.updateOne({ id: row.id, used_at: null }, { $set: { used_at: now } });
    if (claimed.matchedCount !== 1) return false;
    await t.col('users').updateOne({ id: row.user_id }, { $set: { password_hash: hash, failed_logins: 0, locked_until: null } });
    await t.col('sessions').deleteMany({ user_id: row.user_id });
    return Number(row.user_id);
  });
  if (!done) throw new AppError(400, 'bad_token', 'Tautan reset tidak valid atau sudah kedaluwarsa. Minta tautan baru.');
  await audit(done, 'password_reset', req);
  ok(res, { redirect: '/login' });
});
