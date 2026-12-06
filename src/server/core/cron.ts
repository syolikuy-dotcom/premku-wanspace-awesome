import type { IncomingMessage, ServerResponse } from 'http';
import { config } from './config';
import { AppError } from './errors';
import * as sec from '../auth/security';
import * as worker from './worker';
import * as log from './logger';
import { ok } from '../http/http';

export function verifyCronAuth(req: IncomingMessage): void {
  if (!config.cronSecret) {
    throw new AppError(503, 'cron_unconfigured', 'CRON_SECRET belum dikonfigurasi.');
  }
  const authHeader = String(req.headers.authorization || '').trim();
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const token = match ? match[1].trim() : '';
  if (!token || !sec.safeEqual(token, config.cronSecret)) {
    throw new AppError(401, 'unauthorized', 'Akses cron tidak sah.');
  }
}

export async function sweepHandler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  verifyCronAuth(req);
  const result = await worker.runOnce();
  log.info('cron sweep selesai', { skipped: result.skipped });
  ok(res, { swept: true, skipped: result.skipped, at: new Date().toISOString() });
}
