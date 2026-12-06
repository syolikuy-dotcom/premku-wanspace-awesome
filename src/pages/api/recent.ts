import { route } from '@/server/http/api';
import { lim } from '@/server/http/limits';
import * as db from '@/server/core/db';
import type { Row } from '@/server/core/db';
import { ok } from '@/server/http/http';
import { once } from '@/server/core/singleton';

export const config = { api: { bodyParser: false } };

const recentCache = once('shop.recent', () => ({ at: 0, v: [] as Array<{ who: string; product: string; at: string }> }));

const maskFirstName = (v: unknown): string => {
  const f = (String(v || '').trim().split(/\s+/)[0] || '?').slice(0, 20);
  const c = Array.from(f);
  return c.length <= 3 ? `${c[0]}***` : `${c.slice(0, 2).join('')}***${c[c.length - 1]}`;
};

export default route({ method: 'GET', session: false, body: 'none', limits: [lim.api] }, async (_req, res) => {
  if (Date.now() - recentCache.at > 20000) {
    const rows = await db.col('orders').findMany(
      { status: 'success', completed_at: { $ne: null } },
      { sort: { completed_at: -1 }, limit: 8, projection: { user_id: 1, product_name: 1, completed_at: 1 } },
    );
    const uids = Array.from(new Set(rows.map((r) => Number(r.user_id))));
    const users = uids.length ? await db.col('users').findMany({ id: { $in: uids } }, { projection: { id: 1, name: 1, username: 1 } }) : [];
    const umap = new Map(users.map((u) => [Number(u.id), u]));
    const slot = 5 * 60e3;
    recentCache.v = rows.map((x: Row) => {
      const u = umap.get(Number(x.user_id));
      return {
        who: maskFirstName(u ? (u.name || u.username) : '?'),
        product: String(x.product_name),
        at: new Date(Math.floor(new Date(x.completed_at).getTime() / slot) * slot).toISOString(),
      };
    });
    recentCache.at = Date.now();
  }
  res.setHeader('Cache-Control', 'public, max-age=20, s-maxage=20');
  ok(res, { items: recentCache.v });
});
