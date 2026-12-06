'use strict';
const c = require('crypto');
console.log('SESSION_SECRET=' + c.randomBytes(48).toString('base64url'));
console.log('DATA_KEY=' + c.randomBytes(32).toString('hex'));
console.log('CRON_SECRET=' + c.randomBytes(32).toString('base64url'));
console.log('\nSalin baris di atas ke file .env / Vercel Environment Variables. Simpan DATA_KEY baik-baik: kalau hilang, akun yang sudah terkirim tidak bisa dibuka lagi.');
