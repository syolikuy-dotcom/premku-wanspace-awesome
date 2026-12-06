import * as db from './db';
import * as log from './logger';
import * as orders from '../shop/orders';
import * as deposits from '../shop/deposits';
import * as am from '../shop/am';
import * as notify from '../shop/notify';
import * as monitor from '../shop/monitor';
import * as heartbeat from './heartbeat';
import { config } from './config';

let timer: NodeJS.Timeout | undefined;
let janitor: NodeJS.Timeout | undefined;
let watcher: NodeJS.Timeout | undefined;
let busy = false;
let busySince = 0;
const HUNG_MS = 5 * 60e3;
const SWEEPS: [string, () => Promise<void>][] = [['orders', orders.sweep], ['deposits', deposits.sweep], ['am', am.sweep], ['notify', notify.sweep]];

async function tick() {
  if (busy) {
    if (Date.now() - busySince < HUNG_MS) return;
    log.error('worker: tick sebelumnya macet >5 menit, dilanjutkan paksa', { menit: Math.round((Date.now() - busySince) / 60e3) });
  }
  busy = true; busySince = Date.now(); const mine = busySince; heartbeat.beat();
  for (const [name, fn] of SWEEPS) {
    try { await fn(); } catch (e: any) { log.error('worker error', { sweep: name, msg: e.message }); }
  }
  if (busySince === mine) busy = false;
  heartbeat.beat();
}

async function cleanup() {
  try {
    const now = new Date();
    await db.col('sessions').deleteMany({ expires_at: { $lt: now } });
    await db.col('password_resets').deleteMany({ expires_at: { $lt: new Date(now.getTime() - 864e5) } });
    await db.col('webhook_events').deleteMany({ created_at: { $lt: new Date(now.getTime() - 30 * 864e5) } });
    await db.col('audit_log').deleteMany({ created_at: { $lt: new Date(now.getTime() - 90 * 864e5) }, action: { $in: ['login_failed', 'twofa_failed'] } });
  } catch (e: any) { log.error('cleanup error', { msg: e.message }); }
}

async function runOnce(): Promise<{ skipped: boolean }> {
  if (!heartbeat.get().started) heartbeat.markStarted();
  if (busy && Date.now() - busySince < HUNG_MS) {
    return { skipped: true };
  }
  await tick();
  await cleanup();
  await monitor.check();
  return { skipped: false };
}

function start() {
  if (timer) return;
  heartbeat.markStarted();
  if (config.isVercel) return;
  timer = setInterval(tick, 10000); janitor = setInterval(cleanup, 3600e3); watcher = setInterval(() => { monitor.check(); }, 60e3);
  timer.unref(); janitor.unref(); watcher.unref();
  setTimeout(tick, 3000).unref(); setTimeout(cleanup, 5000).unref(); setTimeout(() => { monitor.check(); }, 20e3).unref();
}

function stop() {
  if (timer) clearInterval(timer);
  if (janitor) clearInterval(janitor);
  if (watcher) clearInterval(watcher);
  timer = undefined;
  janitor = undefined;
  watcher = undefined;
}

export { start, stop, runOnce };
