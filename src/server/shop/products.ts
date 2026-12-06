import * as db from '../core/db';
import type { Row, SortSpec } from '../core/db';
import type { ProductPub, SiteSettings } from '../../shared/types';
import { config } from '../core/config';
import * as premku from './premku';
import * as settings from '../core/settings';
import * as sec from '../auth/security';
import * as log from '../core/logger';
import { isDup } from '../core/errors';
import { once } from '../core/singleton';

const slugify = (s: unknown): string =>
  String(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 100) || 'produk';

function inferCategory(name: string, given?: unknown): string {
  const g = typeof given === 'string' ? given.trim().slice(0, 60) : '';
  if (g && g.toLowerCase() !== 'umum' && g.toLowerCase() !== 'lainnya') return g;
  const n = name.toLowerCase();
  if (/netflix|disney|hotstar|viu|vidio|prime video|youtube|hbo|bstation|wetv|iqiyi|crunchyroll|apple tv/.test(n)) return 'Video & Hiburan';
  if (/spotify|apple music|joox|resso|deezer|tidal/.test(n)) return 'Musik & Streaming';
  if (/canva|capcut|alight motion|lightroom|photoshop|adobe|figma|remini|picsart|meitu|wink/.test(n)) return 'Desain & Editing';
  if (/chatgpt|openai|claude|gemini|perplexity|midjourney|quillbot|grammarly|turnitin|notion|zoom|microsoft|office|scribd|duolingo/.test(n)) return 'AI & Produktivitas';
  if (/steam|valorant|mobile legends|free fire|pubg|genshin|roblox|discord|nitro|game/.test(n)) return 'Gaming & Voucher';
  return g || 'Lainnya';
}

function imageSafe(url: unknown): string | null {
  if (!url || typeof url !== 'string' || url.length > 500) return null;
  if (/^\/media\/[a-f0-9]{24}$/.test(url)) return url;
  if (url === '/logo.svg' || url === '/icon.webp') return url;
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' && config.imageHosts.includes(u.hostname.toLowerCase())) return u.href;
  } catch { /* abaikan: best-effort */ }
  return null;
}

const computePrice = (cost: number, s: Pick<SiteSettings, 'markup_pct' | 'markup_flat'>): number =>
  Math.ceil((Math.ceil(cost * (1 + s.markup_pct / 100)) + s.markup_flat) / 50) * 50;

const pub = (r: Row): ProductPub => ({
  id: Number(r.id),
  slug: String(r.slug),
  name: String(r.name),
  category: String(r.category || 'Lainnya'),
  description: String(r.description || ''),
  image: imageSafe(r.image_url),
  price: Number(r.price),
  stock: Number(r.stock),
  available: Number(r.stock) > 0,
});

const st = once('products.sync', () => ({ inflight: null as Promise<{ count: number }> | null, lastSync: 0 }));

function sync(): Promise<{ count: number }> {
  if (st.inflight) return st.inflight;
  st.inflight = (async () => {
    const r = await premku.products();
    const list = Array.isArray(r.products) ? r.products : [];
    const s = await settings.get(true);
    const now = new Date();
    const seen: number[] = [];
    const col = db.col('products');
    const existing = await col.findMany(
      { premku_id: { $ne: null } },
      { projection: { id: 1, premku_id: 1, cost: 1, stock: 1, price: 1, price_locked: 1 } },
    );
    const known = new Map<number, Row>();
    for (const row of existing) known.set(Number(row.premku_id), row);

    const touched: number[] = [];
    const pendingUpdates: Array<() => Promise<unknown>> = [];
    for (const p of list) {
      const pid = Number(p.id);
      const cost = Math.max(0, Math.floor(Number(p.price) || 0));
      if (!Number.isInteger(pid) || pid <= 0 || !p.name) continue;
      seen.push(pid);
      const available = p.status === undefined || p.status === null ? true : String(p.status).toLowerCase() === 'available';
      const stock = available ? Math.max(0, Math.floor(Number(p.stock) || 0)) : 0;
      const price = computePrice(cost, s);
      const ex = known.get(pid);
      if (ex) {
        const nextPrice = Number(ex.price_locked) === 1 ? Number(ex.price) : price;
        if (Number(ex.cost) !== cost || Number(ex.stock) !== stock || Number(ex.price) !== nextPrice) {
          const eid = Number(ex.id);
          pendingUpdates.push(() => col.updateOne({ id: eid }, { $set: { cost, stock, stock_synced_at: now, price: nextPrice, updated_at: now } }));
        } else {
          touched.push(Number(ex.id));
        }
      } else {
        const name = String(p.name).slice(0, 160);
        const base = slugify(name);
        const img = imageSafe(p.image);
        const category = inferCategory(name, p.category);
        for (const slug of [base, `${base}-${pid}`]) {
          try {
            const id = await db.nextSeq('products');
            await col.insertOne({
              id,
              slug,
              premku_id: pid,
              name,
              category,
              description: p.description ? String(p.description).slice(0, 2000) : null,
              image_url: img,
              cost,
              price,
              price_locked: 0,
              stock,
              stock_synced_at: now,
              active: 1,
              created_at: now,
              updated_at: now,
            });
            known.set(pid, { id, premku_id: pid, cost, stock, price, price_locked: 0 });
            break;
          } catch (e) {
            if (!isDup(e, 'uq_products_slug')) throw e;
          }
        }
      }
    }
    for (let i = 0; i < pendingUpdates.length; i += 10) {
      await Promise.all(pendingUpdates.slice(i, i + 10).map((fn) => fn()));
    }
    if (touched.length) {
      await col.updateMany({ id: { $in: touched } }, { $set: { stock_synced_at: now } });
    }
    if (seen.length) {
      await col.updateMany(
        { premku_id: { $ne: null, $nin: seen }, stock: { $ne: 0 } },
        { $set: { stock: 0, stock_synced_at: now, updated_at: now } },
      );
    }
    st.lastSync = Date.now();
    return { count: seen.length };
  })().finally(() => {
    st.inflight = null;
  });
  return st.inflight;
}

async function ensureFresh() {
  if (!config.premku.apiKey) {
    st.lastSync = Date.now();
    return;
  }
  if (Date.now() - st.lastSync < 45000) return;
  const any = await db.col('products').findOne({}, { projection: { id: 1 } });
  const p = sync().catch((e: any) => {
    log.warn('sinkron produk gagal', { msg: e?.message });
    st.lastSync = Date.now() - 30000;
  });
  if (!any) {
    await Promise.race([p, new Promise<void>((r) => setTimeout(r, 8000))]);
  }
}

async function repriceAll() {
  const s = await settings.get(true);
  const rows = await db.col('products').findMany({ price_locked: 0, premku_id: { $ne: null } });
  await db.tx(async (t) => {
    const col = t.col('products');
    for (const r of rows) {
      await col.updateOne({ id: Number(r.id) }, { $set: { price: computePrice(Number(r.cost), s), updated_at: new Date() } });
    }
  });
  return rows.length;
}

async function list({ q = '', category = '', min = 0, max = 0, sort = 'new', page = 1, limit = 24 } = {}) {
  const filter: Record<string, any> = { active: 1 };
  if (q) filter.name = { $regex: sec.escapeRegex(q.slice(0, 60)), $options: 'i' };
  if (category) filter.category = category.slice(0, 60);
  if (min > 0 || max > 0) {
    filter.price = {};
    if (min > 0) filter.price.$gte = min;
    if (max > 0) filter.price.$lte = max;
  }
  const ORDERS: Record<string, SortSpec> = {
    new: { id: -1 },
    price_asc: { price: 1, id: -1 },
    price_desc: { price: -1, id: -1 },
    name: { name: 1, id: -1 },
  };
  const order = Object.prototype.hasOwnProperty.call(ORDERS, sort) ? ORDERS[sort] : ORDERS.new;
  const lim = Math.min(60, Math.max(1, limit | 0));
  const pg = Math.max(1, page | 0);
  const off = (pg - 1) * lim;
  const col = db.col('products');
  const [rows, total] = await Promise.all([
    col.findMany(filter, { sort: order, skip: off, limit: lim }),
    col.countDocuments(filter),
  ]);
  return { items: rows.map(pub), total, page: pg, pages: Math.max(1, Math.ceil(total / lim)) };
}

const categories = async (): Promise<string[]> => {
  const vals = await db.col('products').distinct<string>('category', { active: 1 });
  return vals.filter((c) => typeof c === 'string' && c.length > 0).sort((a, b) => a.localeCompare(b));
};

const bySlug = async (slug: string) => {
  const r = await db.col('products').findOne({ slug: String(slug).slice(0, 120), active: 1 });
  return r ? pub(r) : null;
};

const rowById = (id: number) => db.col('products').findOne({ id, active: 1 });

async function liveStock(row: Row) {
  const r = await premku.stock(row.premku_id);
  const n = Math.max(0, Math.floor(Number(r.stock) || 0));
  await db.col('products').updateOne({ id: row.id }, { $set: { stock: n, stock_synced_at: new Date() } });
  return n;
}

export { sync, ensureFresh, repriceAll, list, categories, bySlug, rowById, liveStock, imageSafe, computePrice, pub, slugify };
