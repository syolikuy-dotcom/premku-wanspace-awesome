import { route } from '@/server/http/api';
import { lim } from '@/server/http/limits';
import { sweepHandler } from '@/server/core/cron';

export const config = { api: { bodyParser: false } };

export default route(
  { method: ['GET', 'POST'], session: false, body: 'none', limits: [lim.health] },
  sweepHandler,
);
