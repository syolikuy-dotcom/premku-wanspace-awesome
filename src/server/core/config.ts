import * as crypto from 'crypto';
import * as dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const flag = (def: boolean) => z.preprocess((v) => (v === undefined ? def : /^(1|true|yes|on)$/i.test(String(v))), z.boolean());

const fallbackSecret = (label: string) => crypto.createHash('sha256').update(`${process.cwd()}:${label}`).digest('hex');

const schema = z.object({
  NODE_ENV: z.string().default('production'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_URL: z.string().url().optional(),
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(1),
  BIND_HOST: z.string().default('0.0.0.0'),
  TRUSTED_PROXY_IPS: z.string().default(''),
  MONGODB_URI: z.string().default(''),
  MONGODB_DB: z.string().default('nivo_premium'),
  SESSION_SECRET: z.string().min(32, 'minimal 32 karakter (jalankan: npm run gen-secrets)').default(() => fallbackSecret('session')),
  DATA_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'harus 64 karakter hex (jalankan: npm run gen-secrets)').default(() => fallbackSecret('data-key')),
  PREMKU_BASE: z.string().url().default('https://premku.com/api'),
  PREMKU_API_KEY: z.string().default(''),
  PREMKU_API_SECRET: z.string().default(''),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_SECURE: flag(false),
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  SMTP_FROM: z.string().default(''),
  ORDER_TTL_MIN: z.coerce.number().int().min(2).max(60).default(5),
  IMAGE_HOSTS: z.string().default('cdn.premku.com'),
  BEHIND_CLOUDFLARE: flag(false),
  ALLOWED_HOSTS: z.string().default(''),
  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  TURNSTILE_SITE_KEY: z.string().default(''),
  TURNSTILE_SECRET_KEY: z.string().default(''),
  ADMIN_ALLOWED_IPS: z.string().default(''),
  ADMIN_USERNAME: z.string().default('admin'),
  ADMIN_EMAIL: z.string().default(''),
  ADMIN_PASSWORD: z.string().default(''),
  ADMIN_REQUIRE_2FA: flag(false),
  LOG_STATIC: flag(false),
  LOG_FORMAT: z.string().default('pretty'),
  LOG_COLOR: flag(true),
  CRON_SECRET: z.string().default(''),
});

const raw: Record<string, string | undefined> = { ...process.env, PORT: process.env.SERVER_PORT || process.env.PORT };
for (const k of Object.keys(raw)) if (raw[k] === '') delete raw[k];

const parsed = schema.safeParse(raw);
if (!parsed.success) {
  console.error('Konfigurasi .env tidak valid:');
  for (const i of parsed.error.issues) console.error(` - ${i.path.join('.')}: ${i.message}`);
  process.exit(1);
}
const e = parsed.data;
const isVercel = process.env.VERCEL === '1';
const vercelHosts = [process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_URL]
  .map((h) => String(h || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase())
  .filter(Boolean);
const appUrl = (e.APP_URL || (isVercel && vercelHosts[0] ? `https://${vercelHosts[0]}` : `http://localhost:${e.PORT}`)).replace(/\/+$/, '');
const allowedHosts = Array.from(new Set([
  new URL(appUrl).host.toLowerCase(),
  ...(isVercel ? vercelHosts : []),
  ...e.ALLOWED_HOSTS.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
]));

export const config = Object.freeze({
  env: e.NODE_ENV,
  isProd: e.NODE_ENV === 'production',
  isVercel,
  port: e.PORT,
  appUrl,
  appHost: new URL(appUrl).host,
  secureCookies: appUrl.startsWith('https://'),
  trustProxy: e.TRUST_PROXY,
  bindHost: e.BIND_HOST,
  trustedProxies: e.TRUSTED_PROXY_IPS.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
  db: { uri: e.MONGODB_URI.trim(), name: e.MONGODB_DB.trim() || 'nivo_premium', configured: Boolean(e.MONGODB_URI.trim()) },
  sessionSecret: e.SESSION_SECRET,
  dataKey: e.DATA_KEY,
  cronSecret: e.CRON_SECRET.trim(),
  premku: { base: e.PREMKU_BASE.replace(/\/+$/, ''), apiKey: e.PREMKU_API_KEY, apiSecret: e.PREMKU_API_SECRET },
  smtp: { host: e.SMTP_HOST, port: e.SMTP_PORT, secure: e.SMTP_SECURE, user: e.SMTP_USER, pass: e.SMTP_PASS, from: e.SMTP_FROM, enabled: Boolean(e.SMTP_HOST && e.SMTP_FROM) },
  orderTtlMin: e.ORDER_TTL_MIN,
  imageHosts: e.IMAGE_HOSTS.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  behindCloudflare: e.BEHIND_CLOUDFLARE,
  allowedHosts,
  turnstile: { siteKey: e.TURNSTILE_SITE_KEY, secret: e.TURNSTILE_SECRET_KEY, enabled: Boolean(e.TURNSTILE_SITE_KEY && e.TURNSTILE_SECRET_KEY) },
  google: { clientId: e.GOOGLE_CLIENT_ID, secret: e.GOOGLE_CLIENT_SECRET, enabled: Boolean(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET) },
  adminIps: e.ADMIN_ALLOWED_IPS.split(',').map((s) => s.trim()).filter(Boolean),
  admin: { username: e.ADMIN_USERNAME, email: e.ADMIN_EMAIL, password: e.ADMIN_PASSWORD, require2fa: e.ADMIN_REQUIRE_2FA },
  log: { statics: e.LOG_STATIC, json: e.LOG_FORMAT === 'json', color: e.LOG_COLOR },
});
