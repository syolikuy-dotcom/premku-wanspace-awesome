import * as crypto from 'crypto';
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
  let username: string;
  let email: string;
  try {
    username = fields.username.parse(config.admin.username || 'admin');
    email = fields.email.parse(config.admin.email || defaultEmail());
  } catch (e: any) {
    log.warn('ADMIN_USERNAME / ADMIN_EMAIL tidak valid, pembuatan admin otomatis dilewati', {
      alasan: e?.issues?.[0]?.message,
    });
    return;
  }

  const users = db.rawCollection('users');
  const ex = await users.findOne({ $or: [{ username }, { email }] });
  if (ex) {
    if (ex.role === 'admin') log.info('Admin siap', { username, email, status: ex.status });
    else log.warn('Username/email admin sudah dipakai akun biasa, tidak dipromosikan otomatis.', { username, email });
    return;
  }

  let password = config.admin.password;
  let generated = false;
  if (password && !fields.password.safeParse(password).success) {
    log.warn('ADMIN_PASSWORD tidak memenuhi aturan (min 8 karakter, huruf besar, huruf kecil, angka, bukan password umum): dibuat password acak');
    password = '';
  }
  if (!password) {
    password = `${crypto.randomBytes(12).toString('base64url')}aA1`;
    generated = true;
  }

  try {
    const id = await db.nextSeqRaw('users');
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
      last_login_at: null,
      created_at: new Date(),
    });
  } catch (e) {
    if (isDup(e)) return;
    throw e;
  }
  log.info('Admin dibuat otomatis dan tersimpan di database', { username, email });
  if (generated) {
    console.log(`\n  ┌─ AKUN ADMIN (ditampilkan SEKALI) ─────────────────────────\n  │ Username : ${username}\n  │ Email    : ${email}\n  │ Password : ${password}\n  │ Simpan sekarang lalu ganti di menu Akun saya.\n  └──────────────────────────────────────────────────────────\n`);
  } else {
    log.info('Password admin sesuai ADMIN_PASSWORD di .env');
  }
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
