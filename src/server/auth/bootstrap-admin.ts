import * as db from '../core/db';
import { config } from '../core/config';
import * as sec from './security';
import * as log from '../core/logger';
import { fields } from '../http/validate';
import { AppError, isDup } from '../core/errors';

function defaultEmail() {
  const h = config.appHost.replace(/:\d+$/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(h) && !/^\d+(\.\d+){3}$/.test(h) ? `admin@${h}` : 'admin@nivo.local';
}

async function hasAnyAdmin(): Promise<boolean> {
  const c = await db.col('users').countDocuments({ role: 'admin', status: 'active' });
  return c > 0;
}

async function ensureAdmin() {
  const rawUser = String(config.admin.username || 'admin').trim() || 'admin';
  const userValid = fields.email.safeParse(rawUser).success || /^[A-Za-z0-9._-]{2,40}$/.test(rawUser);
  const username = userValid ? rawUser : 'admin';
  if (!userValid) {
    log.warn('ADMIN_USERNAME memuat karakter tidak valid, memakai fallback "admin"');
  }

  const rawEmail = String(config.admin.email || '').trim().toLowerCase();
  const email = fields.email.safeParse(rawEmail).success
    ? rawEmail
    : fields.email.safeParse(username).success
      ? username.toLowerCase()
      : defaultEmail();

  const envPassword = String(config.admin.password || '');
  const users = db.rawCollection('users');
  let ex = await users.findOne({
    $or: [
      { username },
      { username: { $regex: `^${sec.escapeRegex(username)}$`, $options: 'i' } },
      { email },
    ],
  });
  if (!ex && envPassword && !rawEmail) {
    ex = await users.findOne({
      role: 'admin',
      $or: [{ email: { $in: [defaultEmail(), 'admin@nivo.local'] } }, { username: 'admin' }],
    });
  }

  if (ex) {
    if (ex.role !== 'admin') {
      log.warn('Username/email admin sudah dipakai akun biasa, tidak dipromosikan otomatis.', { username, email });
      return;
    }
    if (envPassword) {
      const samePass = ex.password_hash ? await sec.verifyPassword(envPassword, ex.password_hash).catch(() => false) : false;
      const canRename =
        ex.username !== username &&
        !(await users.findOne({ username: { $regex: `^${sec.escapeRegex(username)}$`, $options: 'i' }, id: { $ne: ex.id } }));
      const needUnlock = ex.status !== 'active' || Number(ex.failed_logins || 0) > 0 || Boolean(ex.locked_until);
      if (!samePass || canRename || needUnlock) {
        const patch: Record<string, any> = {
          status: 'active',
          failed_logins: 0,
          locked_until: null,
          updated_at: new Date(),
        };
        if (canRename) patch.username = username;
        if (!samePass) patch.password_hash = await sec.hashPassword(envPassword);
        await users.updateOne({ id: ex.id }, { $set: patch });
        log.info('Akun admin disinkronkan dengan .env', { username: canRename ? username : ex.username, email: ex.email });
        return;
      }
    }
    log.info('Admin siap', { username: ex.username, email: ex.email, status: ex.status });
    return;
  }

  if (!envPassword) {
    log.info('ADMIN_PASSWORD di .env belum diisi; lewati pembuatan admin otomatis');
    return;
  }

  try {
    const id = await db.nextSeqRaw('users');
    await users.insertOne({
      id,
      username,
      email,
      name: 'Administrator',
      password_hash: await sec.hashPassword(envPassword),
      role: 'admin',
      status: 'active',
      balance: 0,
      google_sub: null,
      totp_enabled: 0,
      totp_secret_enc: null,
      totp_last_step: null,
      failed_logins: 0,
      locked_until: null,
      last_login_at: null,
      created_at: new Date(),
    });
  } catch (e) {
    if (isDup(e)) return;
    throw e;
  }
  log.info('Admin dibuat otomatis sesuai ADMIN_USERNAME & ADMIN_PASSWORD di .env', { username, email });
}

async function claimFirstAdmin({ username, email, password }: { username: string; email: string; password: string }): Promise<number> {
  if (config.admin.password) {
    throw new AppError(403, 'forbidden', 'Setup admin awal dinonaktifkan karena ADMIN_PASSWORD terkonfigurasi.');
  }
  const users = db.col('users');
  const existingAdmins = await users.countDocuments({ role: 'admin', status: 'active' });
  if (existingAdmins > 0) {
    throw new AppError(409, 'already_initialized', 'Akun admin sudah ada.');
  }
  const id = await db.nextSeq('users');
  try {
    await users.insertOne({
      id,
      username,
      email,
      name: 'Administrator',
      password_hash: await sec.hashPassword(password),
      role: 'admin',
      status: 'active',
      balance: 0,
      google_sub: null,
      totp_enabled: 0,
      totp_secret_enc: null,
      totp_last_step: null,
      failed_logins: 0,
      locked_until: null,
      last_login_at: new Date(),
      created_at: new Date(),
    });
    return id;
  } catch (e) {
    if (isDup(e)) throw new AppError(409, 'taken', 'Username atau email sudah terdaftar.');
    throw e;
  }
}

export { ensureAdmin, hasAnyAdmin, claimFirstAdmin };
