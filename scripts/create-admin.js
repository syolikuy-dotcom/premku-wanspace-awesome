'use strict';
const crypto = require('crypto');
const { requireDist } = require('./_dist');
const db = requireDist('core/db');
const { run } = requireDist('core/migrate');
const { hashPassword } = requireDist('auth/security');
const { username: U, email: E, password: P } = requireDist('http/validate').fields;

(async () => {
  const [, , un, em, pw] = process.argv;
  if (!un || !em) { console.error('Pakai: node scripts/create-admin.js <username> <email> [password]'); process.exit(1); }
  const username = U.parse(un);
  const email = E.parse(em);
  const generated = !pw;
  const password = pw || (crypto.randomBytes(9).toString('base64url') + 'aA1');
  P.parse(password);
  await run();
  const hash = await hashPassword(password);
  const users = db.col('users');
  const ex = await users.findOne({ $or: [{ username }, { email }] });
  if (ex) {
    await users.updateOne(
      { id: ex.id },
      { $set: { role: 'admin', status: 'active', password_hash: hash, failed_logins: 0, locked_until: null } },
    );
  } else {
    const id = await db.nextSeq('users');
    await users.insertOne({
      id,
      username,
      email,
      name: username,
      password_hash: hash,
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
  }
  console.log(`Admin siap: ${username}`);
  if (generated) console.log(`Password sementara: ${password}   (segera ganti di menu Akun saya)`);
  await db.close();
  process.exit(0);
})().catch((e) => { console.error('Gagal:', e.message); process.exit(1); });
