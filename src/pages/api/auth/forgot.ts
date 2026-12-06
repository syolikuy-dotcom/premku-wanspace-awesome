import { route } from '@/server/http/api';
import * as db from '@/server/core/db';
import * as sec from '@/server/auth/security';
import { lim } from '@/server/http/limits';
import { ok, ip } from '@/server/http/http';
import * as log from '@/server/core/logger';
import { config as appConfig } from '@/server/core/config';
import * as turnstile from '@/server/auth/turnstile';
import * as mailer from '@/server/auth/mailer';
import * as settings from '@/server/core/settings';
import { schemas } from '@/server/http/validate';

export const config = { api: { bodyParser: false } };

export default route({ method: 'POST', limits: [lim.forgot] }, async (req, res) => {
  const { email, captcha } = schemas.forgot.parse(req.body);
  await turnstile.check(captcha, ip(req));
  const generic = { message: 'Jika email terdaftar, tautan reset password sudah dikirim. Berlaku 15 menit.' };
  ok(res, generic);
  setImmediate(async () => {
    try {
      const u = await db.col('users').findOne({ email, status: 'active' }, { projection: { id: 1, name: 1, email: 1 } });
      if (!u) return;
      const resetsCol = db.col('password_resets');
      const recent = await resetsCol.countDocuments({ user_id: u.id, created_at: { $gt: new Date(Date.now() - 3600e3) } });
      if (recent >= 3) return;
      const now = new Date();
      await resetsCol.updateMany({ user_id: u.id, used_at: null }, { $set: { used_at: now } });
      const token = sec.randomToken(32);
      const rid = await db.nextSeq('password_resets');
      await resetsCol.insertOne({
        id: rid,
        user_id: u.id,
        token_hash: sec.sha256(token),
        expires_at: new Date(Date.now() + 15 * 60e3),
        used_at: null,
        created_at: now,
      });
      const s = await settings.get();
      await mailer.sendResetEmail({
        to: u.email,
        name: u.name,
        link: `${appConfig.appUrl}/reset-password?token=${token}`,
        siteName: s.site_name,
      });
    } catch (e: any) {
      log.error('kirim email reset gagal', { msg: e?.message });
    }
  });
});
