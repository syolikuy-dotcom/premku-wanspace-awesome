import type { IncomingMessage } from 'http';
import * as db from './db';
import * as log from './logger';

export const audit = async (userId: number | null, action: string, req: IncomingMessage | null, meta?: unknown): Promise<unknown> => {
  try {
    const id = await db.nextSeq('audit_log');
    return await db.col('audit_log').insertOne({
      id,
      user_id: userId,
      action,
      ip: String((req && req.ip) || '').slice(0, 45),
      meta: meta ? JSON.stringify(meta).slice(0, 2000) : null,
      created_at: new Date(),
    });
  } catch (e: any) {
    log.error('audit gagal ditulis', { action, user: userId, msg: e && e.message });
    return undefined;
  }
};
