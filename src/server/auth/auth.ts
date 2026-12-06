import type { IncomingMessage, ServerResponse } from 'http';
import * as cookie from 'cookie';
import { config } from '../core/config';
import { isSecure, hostAllowed, adminIpOk } from '../http/net';
import * as db from '../core/db';
import type { Row } from '../core/db';
import type { SessionUser } from '../../shared/types';
import * as sec from './security';
import { AppError } from '../core/errors';

const names = (req: IncomingMessage) => {
  const p = isSecure(req) ? '__Host-' : '';
  return { SID: `${p}nivo_sid`, CSRF: `${p}nivo_csrf`, secure: Boolean(p) };
};
const SESSION_DAYS = 14;
const ADMIN_SESSION_MS = 8 * 3600e3;
const sessionMs = (role: string): number => (role === 'admin' ? ADMIN_SESSION_MS : SESSION_DAYS * 864e5);
const SESSION_RE = /^[A-Za-z0-9_-]{43}$/;

function isIframeCtx(req: IncomingMessage): boolean {
  const dest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  return dest === 'iframe' || site === 'cross-site' || req.headers['x-embedded'] === '1';
}

function setCookie(req: IncomingMessage, res: ServerResponse, name: string, value: string, maxAgeSec: number): void {
  const httpsProto = names(req).secure || String(req.headers.origin || req.headers.referer || '').startsWith('https://');
  const crossSite = isIframeCtx(req) && httpsProto;
  const line = cookie.serialize(name, value, {
    path: '/',
    httpOnly: true,
    sameSite: crossSite ? 'none' : 'lax',
    secure: crossSite ? true : names(req).secure,
    ...(crossSite ? { partitioned: true } : {}),
    maxAge: maxAgeSec,
  });
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev === undefined ? [line] : ([] as string[]).concat(prev as string | string[], line));
}

const publicUser = (r: Row): SessionUser => ({
  id: r.id,
  username: r.username,
  email: r.email,
  name: r.name,
  role: r.role,
  balance: Number(r.balance),
  twofa: Boolean(r.totp_enabled),
});

async function attach(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.nivoAttached) return;
  req.nivoAttached = true;
  const { SID, CSRF } = names(req);
  const c = cookie.parse(req.headers.cookie || '');
  const rawCsrf = c[CSRF] || c.nivo_csrf || c['__Host-nivo_csrf'];
  req.cookieCsrfValid = sec.csrfValid(rawCsrf);
  req.csrfToken = req.cookieCsrfValid ? String(rawCsrf) : sec.csrfCreate();
  if (!req.cookieCsrfValid) setCookie(req, res, CSRF, req.csrfToken, 60 * 60 * 24 * 30);
  req.user = null;
  const sid = c[SID] || c.nivo_sid || c['__Host-nivo_sid'];
  if (!sid || !SESSION_RE.test(sid)) return;
  const now = new Date();
  const sess = await db.col('sessions').findOne({ token_hash: sec.sha256(sid), expires_at: { $gt: now } });
  if (!sess) return;
  const user = await db.col('users').findOne({ id: Number(sess.user_id) });
  if (!user || user.status !== 'active') return;
  req.user = publicUser(user);
  req.sessionId = Number(sess.id);
  const lastSeen = sess.last_seen_at ? new Date(sess.last_seen_at).getTime() : 0;
  if (now.getTime() - lastSeen > 5 * 60e3) {
    await db.col('sessions').updateOne(
      { id: Number(sess.id) },
      { $set: { last_seen_at: now, expires_at: new Date(now.getTime() + sessionMs(user.role)) } },
    );
  }
}

async function startSession(req: IncomingMessage, res: ServerResponse, userId: number, role: string = 'user'): Promise<void> {
  const token = sec.randomToken(32);
  const now = new Date();
  const sid = await db.nextSeq('sessions');
  await db.col('sessions').insertOne({
    id: sid,
    user_id: userId,
    token_hash: sec.sha256(token),
    ip: String(req.ip || '').slice(0, 45),
    ua: String(req.headers['user-agent'] || '').slice(0, 255),
    last_seen_at: now,
    expires_at: new Date(now.getTime() + sessionMs(role)),
    created_at: now,
  });
  const all = await db.col('sessions').findMany({ user_id: userId }, { sort: { id: -1 }, projection: { id: 1 } });
  if (all.length > 10) {
    const staleIds = all.slice(10).map((s) => s.id);
    if (staleIds.length) await db.col('sessions').deleteMany({ user_id: userId, id: { $in: staleIds } });
  }
  setCookie(req, res, names(req).SID, token, Math.floor(sessionMs(role) / 1000));
  const t = sec.csrfCreate();
  req.csrfToken = t;
  setCookie(req, res, names(req).CSRF, t, 60 * 60 * 24 * 30);
}

async function endSession(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.sessionId) await db.col('sessions').deleteOne({ id: req.sessionId });
  setCookie(req, res, names(req).SID, '', 0);
}

const endOtherSessions = (userId: number, keepId?: number) =>
  db.col('sessions').deleteMany({ user_id: userId, id: { $ne: keepId || 0 } });

const endAllSessions = (userId: number) =>
  db.col('sessions').deleteMany({ user_id: userId });

function requireAuth(req: IncomingMessage): void {
  if (!req.user) throw new AppError(401, 'unauthorized', 'Masuk dulu untuk melanjutkan.');
}

function requireAdmin(req: IncomingMessage): void {
  if (!adminIpOk(req)) throw new AppError(404, 'not_found', 'Endpoint tidak ditemukan.');
  if (!req.user) throw new AppError(401, 'unauthorized', 'Masuk dulu untuk melanjutkan.');
  if (req.user.role !== 'admin') throw new AppError(403, 'forbidden', 'Akses ditolak.');
  if (config.admin.require2fa && !req.user.twofa) {
    throw new AppError(403, 'twofa_required', 'Aktifkan autentikasi dua langkah (2FA) di menu Akun saya untuk membuka panel admin.');
  }
}

function csrfGuard(req: IncomingMessage): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method || '')) return;
  const deny = () => new AppError(403, 'csrf', 'Sesi tidak valid. Muat ulang halaman lalu coba lagi.');
  const origin = req.headers.origin;
  let originVerified = false;
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch { throw deny(); }
    const allowed = hostAllowed(host, req) || (!config.isProd && /^localhost(:\d+)?$/.test(host));
    if (!allowed) throw deny();
    originVerified = true;
  } else {
    const site = req.headers['sec-fetch-site'];
    if (site && !['same-origin', 'none'].includes(String(site))) throw deny();
  }
  const hdr = req.headers['x-csrf-token'];
  if (typeof hdr !== 'string') throw deny();
  if (req.cookieCsrfValid) {
    if (!sec.safeEqual(hdr, req.csrfToken)) throw deny();
    return;
  }
  const httpsProto = names(req).secure || String(req.headers.origin || '').startsWith('https://');
  if (originVerified && httpsProto && isIframeCtx(req) && sec.csrfValid(hdr)) return;
  throw deny();
}

export { attach, startSession, endSession, endOtherSessions, endAllSessions, requireAuth, requireAdmin, csrfGuard, publicUser };
