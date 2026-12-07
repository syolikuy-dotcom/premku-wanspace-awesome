import type { GetServerSideProps, GetServerSidePropsContext, GetServerSidePropsResult } from 'next';
import * as db from './core/db';
import type { Row } from './core/db';
import * as settings from './core/settings';
import * as products from './shop/products';
import * as orders from './shop/orders';
import * as deposits from './shop/deposits';
import * as am from './shop/am';
import * as monitor from './shop/monitor';
import * as twofa from './auth/twofa';
import { config } from './core/config';
import * as sec from './auth/security';
import * as log from './core/logger';
import { AppError } from './core/errors';
import * as auth from './auth/auth';
import { ensureIp, adminIpOk } from './http/net';
import { once } from './core/singleton';
import type {
  SiteSettings, SiteStats, CatalogFilters, OrderFilters, HomeProps, CatalogProps, ProductProps, CheckoutProps, LoginProps, RegisterProps, ForgotProps, ResetProps,
  DashboardProps, AccountProps, OrdersProps, OrderProps, DepositProps, DepositViewProps, AmProps,
  AdminHomeProps, AdminProductsProps, AdminUsersProps, AdminOrdersProps, AdminSettingsProps,
} from '../shared/types';

type Ctx = GetServerSidePropsContext;
interface Redirect { redirect: string }
interface NotFound { notFound: true }
type Data<P> = Omit<P, 'user' | 'site' | 'csrf'>;

interface Registry {
  home: HomeProps; catalog: CatalogProps; product: ProductProps; checkout: CheckoutProps;
  login: LoginProps; register: RegisterProps; forgot: ForgotProps; reset: ResetProps;
  dashboard: DashboardProps; account: AccountProps; orders: OrdersProps; order: OrderProps;
  deposit: DepositProps; depositView: DepositViewProps; am: AmProps;
  adminHome: AdminHomeProps; adminProducts: AdminProductsProps; adminUsers: AdminUsersProps; adminOrders: AdminOrdersProps; adminSettings: AdminSettingsProps;
}
type Loaders = { [K in keyof Registry]: (ctx: Ctx, s: SiteSettings) => Promise<Data<Registry[K]> | Redirect | NotFound> };

const clean = (o: unknown) => JSON.parse(JSON.stringify(o));
const str = (v: unknown, n = 100): string => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const num = (v: unknown): number => { const n = parseInt(String(v), 10); return Number.isFinite(n) && n > 0 ? Math.min(n, 1e9) : 0; };
const NF: NotFound = { notFound: true };
const toLogin = (ctx: Ctx): Redirect => ({ redirect: `/login?next=${encodeURIComponent(ctx.resolvedUrl || '/dashboard')}` });
const isAdmin = (ctx: Ctx): boolean => Boolean(ctx.req.user && ctx.req.user.role === 'admin' && adminIpOk(ctx.req));
const adminGuard = (ctx: Ctx): Redirect | NotFound | null => {
  if (!isAdmin(ctx)) return NF;
  if (config.admin.require2fa && !(ctx.req.user as { twofa: boolean }).twofa) return { redirect: '/account?2fa=required' };
  return null;
};
const guestOnly = (ctx: Ctx): Redirect | null => (ctx.req.user ? { redirect: '/dashboard' } : null);
const startOfDayWIB = () => { const d = new Date(Date.now() + 7 * 3600e3); d.setUTCHours(0, 0, 0, 0); return new Date(d.getTime() - 7 * 3600e3); };
const SORTS: CatalogFilters['sort'][] = ['new', 'price_asc', 'price_desc', 'name'];
const STATUSES = ['pending', 'paid', 'processing', 'success', 'failed', 'canceled', 'expired'];

async function userMap(ids: number[]): Promise<Map<number, string>> {
  const uniq = Array.from(new Set(ids.filter((n) => Number.isInteger(n))));
  if (!uniq.length) return new Map();
  const rows = await db.col('users').findMany({ id: { $in: uniq } }, { projection: { id: 1, username: 1 } });
  return new Map(rows.map((u) => [Number(u.id), String(u.username || '')]));
}

const sc = once('pages.siteStats', () => ({ at: 0, v: null as SiteStats | null }));
async function siteStats(): Promise<SiteStats> {
  if (sc.v && Date.now() - sc.at < 30000) return sc.v;
  const ordersCol = db.col('orders');
  const usersCol = db.col('users');
  const sessionsCol = db.col('sessions');
  const [soldAgg, trx, users, today, onlineUsers] = await Promise.all([
    ordersCol.aggregate([{ $match: { status: 'success' } }, { $group: { _id: null, sold: { $sum: '$qty' } } }]),
    ordersCol.countDocuments({ status: 'success' }),
    usersCol.countDocuments({}),
    usersCol.countDocuments({ created_at: { $gte: startOfDayWIB() } }),
    sessionsCol.distinct('user_id', { last_seen_at: { $gte: new Date(Date.now() - 10 * 60e3) } }),
  ]);
  const v: SiteStats = {
    sold: Number(soldAgg[0]?.sold || 0),
    trx,
    users,
    today,
    online: onlineUsers.length,
  };
  sc.at = Date.now();
  sc.v = v;
  return v;
}

const loaders: Loaders = {
  async home() {
    await products.ensureFresh().catch(() => {});
    const [stats, popular, categories] = await Promise.all([siteStats(), products.list({ limit: 8 }), products.categories()]);
    return { shell: 'store' as const, stats, popular: popular.items, categories };
  },
  async catalog(ctx: GetServerSidePropsContext) {
    await products.ensureFresh().catch(() => {});
    const q = ctx.query;
    const sortIn = str(q.sort, 20) as CatalogFilters['sort'];
    const f: CatalogFilters = { q: str(q.q, 60), category: str(q.category, 60), min: num(q.min), max: num(q.max), sort: SORTS.includes(sortIn) ? sortIn : 'new', page: num(q.page) || 1, limit: 24 };
    const [res, cats] = await Promise.all([products.list(f), products.categories()]);
    return { shell: 'store' as const, filters: f, categories: cats, ...res };
  },
  async product(ctx: GetServerSidePropsContext) {
    await products.ensureFresh().catch(() => {});
    const p = await products.bySlug(str(ctx.params?.slug, 120));
    return p ? { shell: 'store' as const, product: p } : NF;
  },
  async checkout(ctx: GetServerSidePropsContext) {
    if (!ctx.req.user) return toLogin(ctx);
    const p = await products.bySlug(str(ctx.query.p, 120));
    if (!p) return { redirect: '/products' };
    if (!p.available) return { redirect: `/products/${p.slug}` };
    const qty = Math.max(1, Math.min(num(ctx.query.qty) || 1, 50, p.stock));
    return { shell: 'store' as const, product: p, qty };
  },
  async login(ctx: GetServerSidePropsContext) {
    return guestOnly(ctx) || { shell: 'store' as const, next: str(ctx.query.next, 300), gerr: str(ctx.query.ge, 20) };
  },
  async register(ctx: GetServerSidePropsContext) { return guestOnly(ctx) || { shell: 'store' as const }; },
  async forgot(ctx: GetServerSidePropsContext) { return guestOnly(ctx) || { shell: 'store' as const }; },
  async reset(ctx: GetServerSidePropsContext) { return guestOnly(ctx) || { shell: 'store' as const, token: str(ctx.query.token, 80) }; },

  async dashboard(ctx: GetServerSidePropsContext) {
    const u = ctx.req.user; if (!u) return toLogin(ctx);
    const [row, userOrders, recent, stats] = await Promise.all([
      db.col('users').findOne({ id: u.id }, { projection: { created_at: 1, last_login_at: 1 } }),
      db.col('orders').findMany({ user_id: u.id }, { projection: { status: 1, total: 1 } }),
      orders.listForUser(u.id, 5),
      siteStats(),
    ]);
    let spent = 0; let okCount = 0; let waiting = 0;
    for (const o of userOrders) {
      if (o.status === 'success') { spent += Number(o.total || 0); okCount += 1; }
      else if (o.status === 'pending') waiting += 1;
    }
    return { shell: 'app' as const, title: 'Dashboard', since: row!.created_at, lastLogin: row!.last_login_at, spent, ok: okCount, waiting, recent, stats };
  },
  async account(ctx: GetServerSidePropsContext) {
    const u = ctx.req.user; if (!u) return toLogin(ctx);
    const row = await db.col('users').findOne({ id: u.id }, { projection: { created_at: 1, google_sub: 1 } });
    const google = { enabled: config.google.enabled, linked: Boolean(row?.google_sub), flash: str(ctx.query.google, 20) };
    return { shell: 'app' as const, title: 'Akun saya', joined: row!.created_at, twofa: await twofa.view(u), google };
  },
  async orders(ctx: GetServerSidePropsContext) {
    const u = ctx.req.user; if (!u) return toLogin(ctx);
    const sIn = str(ctx.query.status, 20);
    const filters: OrderFilters = { status: STATUSES.includes(sIn) ? sIn : '', q: str(ctx.query.q, 60), page: num(ctx.query.page) || 1 };
    const r = await orders.listPage(u.id, { ...filters, limit: 15 });
    return { shell: 'app' as const, title: 'Pesanan saya', list: r.items, filters: { ...filters, page: r.page }, total: r.total, pages: r.pages, counts: r.counts };
  },
  async order(ctx: GetServerSidePropsContext) {
    const u = ctx.req.user; if (!u) return toLogin(ctx);
    const no = str(ctx.params?.orderNo, 20);
    if (!/^PT\d{6}[0-9A-F]{6}$/.test(no)) return NF;
    const o = await orders.getForUser(u, no);
    return o ? { shell: 'app' as const, title: 'Status transaksi', order: o } : NF;
  },
  async deposit(ctx: GetServerSidePropsContext, s: SiteSettings) {
    const u = ctx.req.user; if (!u) return toLogin(ctx);
    return { shell: 'app' as const, title: 'Deposit', list: await deposits.listForUser(u.id, 20), limits: { min: s.min_deposit, max: s.max_deposit } };
  },
  async depositView(ctx: GetServerSidePropsContext) {
    const u = ctx.req.user; if (!u) return toLogin(ctx);
    const no = str(ctx.params?.no, 20);
    if (!/^DP\d{6}[0-9A-F]{6}$/.test(no)) return NF;
    const d = await deposits.getForUser(u, no);
    return d ? { shell: 'app' as const, title: 'Status deposit', deposit: d } : NF;
  },
  async am(ctx: GetServerSidePropsContext, s: SiteSettings) {
    const u = ctx.req.user; if (!u) return toLogin(ctx);
    const history = await am.listForUser(u.id, 30);
    const tabIn = str(ctx.query.tab, 10) as AmProps['tab'];
    const tab = ['single', 'bulk', 'history'].includes(tabIn) ? tabIn : 'single';
    return { shell: 'app' as const, title: 'Order Akun AM', tab, price: s.am_price, pending: history.filter((h) => h.status === 'pending_verify'), history };
  },

  async adminHome(ctx: GetServerSidePropsContext) {
    { const g = adminGuard(ctx); if (g) return g; }
    const ordersCol = db.col('orders');
    const [revAgg, okCount, inflight, attnRaw, amRaw, stats] = await Promise.all([
      ordersCol.aggregate([{ $match: { status: 'success' } }, { $group: { _id: null, rev: { $sum: '$total' } } }]),
      ordersCol.countDocuments({ status: 'success' }),
      ordersCol.countDocuments({ status: { $in: ['paid', 'processing'] } }),
      ordersCol.findMany(
        { $or: [{ status: { $in: ['paid', 'processing'] } }, { status: 'failed', $or: [{ refunded_at: null }, { refunded_at: { $exists: false } }] }] },
        { sort: { id: -1 }, limit: 20 },
      ),
      db.col('am_orders').findMany({ status: 'review' }, { sort: { id: -1 }, limit: 20 }),
      siteStats(),
    ]);
    const umap = await userMap([...attnRaw.map((x) => Number(x.user_id)), ...amRaw.map((x) => Number(x.user_id))]);
    const attn = attnRaw.map((o) => ({
      order_no: o.order_no, product_name: o.product_name, total: Number(o.total), status: o.status,
      fail_reason: o.fail_reason || null, attempts: Number(o.attempts || 0), created_at: o.created_at,
      username: umap.get(Number(o.user_id)) || '-',
    }));
    const amReview = amRaw.map((a) => ({
      order_no: a.order_no, kind: a.kind, email: a.email || null, total: Number(a.total), status: a.status,
      fail_reason: a.fail_reason || null, created_at: a.created_at,
      username: umap.get(Number(a.user_id)) || '-',
    }));
    const health = await monitor.snapshot();
    return { shell: 'app' as const, title: 'Admin', admin: true as const, revenue: Number(revAgg[0]?.rev || 0), ok: okCount, inflight, attn, amReview, stats, health };
  },
  async adminProducts(ctx: GetServerSidePropsContext) {
    { const g = adminGuard(ctx); if (g) return g; }
    const q = str(ctx.query.q, 60);
    const filter = q ? { name: { $regex: sec.escapeRegex(q), $options: 'i' } } : {};
    const rows = await db.col('products').findMany(filter, { sort: { id: -1 }, limit: 100 });
    return {
      shell: 'app' as const,
      title: 'Admin · Produk',
      admin: true as const,
      q,
      rows: rows.map((r: Row) => ({
        id: Number(r.id), slug: r.slug, premku_id: r.premku_id ?? null, name: r.name, category: r.category,
        description: r.description ?? null, image_url: r.image_url ?? null,
        cost: Number(r.cost), price: Number(r.price), price_locked: Boolean(r.price_locked), stock: Number(r.stock), active: Boolean(r.active),
      })),
    };
  },
  async adminUsers(ctx: GetServerSidePropsContext) {
    { const g = adminGuard(ctx); if (g) return g; }
    const q = str(ctx.query.q, 60);
    const rx = q ? { $regex: sec.escapeRegex(q), $options: 'i' } : null;
    const filter = rx ? { $or: [{ username: rx }, { email: rx }] } : {};
    const rows = await db.col('users').findMany(filter, { sort: { id: -1 }, limit: 100 });
    return {
      shell: 'app' as const,
      title: 'Admin · Pengguna',
      admin: true as const,
      q,
      rows: rows.map((r: Row) => ({
        id: Number(r.id), username: r.username, email: r.email, name: r.name, role: r.role, status: r.status,
        balance: Number(r.balance), last_login_at: r.last_login_at ?? null, created_at: r.created_at,
      })),
    };
  },
  async adminOrders(ctx: GetServerSidePropsContext) {
    { const g = adminGuard(ctx); if (g) return g; }
    const sIn = str(ctx.query.status, 20);
    const status = STATUSES.includes(sIn) ? sIn : '';
    const rows = await db.col('orders').findMany(status ? { status } : {}, { sort: { id: -1 }, limit: 100 });
    const umap = await userMap(rows.map((r) => Number(r.user_id)));
    return {
      shell: 'app' as const,
      title: 'Admin · Pesanan',
      admin: true as const,
      status,
      rows: rows.map((r: Row) => ({
        order_no: r.order_no, product_name: r.product_name, qty: Number(r.qty), total: Number(r.total), pay_method: r.pay_method,
        status: r.status, fail_reason: r.fail_reason ?? null, attempts: Number(r.attempts || 0),
        refunded: Boolean(r.refunded_at), created_at: r.created_at, username: umap.get(Number(r.user_id)) || '-',
      })),
    };
  },
  async adminSettings(ctx: GetServerSidePropsContext, s: SiteSettings) {
    { const g = adminGuard(ctx); if (g) return g; }
    return { shell: 'app' as const, title: 'Admin · Pengaturan', admin: true as const, s };
  },
};

async function run<K extends keyof Registry>(name: K, ctx: Ctx): Promise<GetServerSidePropsResult<Registry[K]>> {
  const fn = loaders[name];
  if (!fn) throw new AppError(500, 'no_loader', `Loader ${name} tidak ada`);
  const s = await settings.get();
  let out: Redirect | NotFound | Data<Registry[K]>;
  try { out = await fn(ctx, s); } catch (e: any) { log.error('loader gagal', { name, msg: e?.message }); throw e; }
  if ('redirect' in out) return { redirect: { destination: out.redirect, permanent: false } };
  if ('notFound' in out) return { notFound: true };
  const u = ctx.req.user;
  const props = clean({
    ...out,
    user: u ? { id: u.id, name: u.name, username: u.username, email: u.email, role: u.role, balance: u.balance, twofa: u.twofa } : null,
    site: settings.publicSite(s),
    csrf: ctx.req.csrfToken,
  });
  return { props: props as Registry[K] };
}

const ssr = <K extends keyof Registry>(name: K): GetServerSideProps<Registry[K]> => async (ctx) => {
  ensureIp(ctx.req);
  await auth.attach(ctx.req, ctx.res);
  return run(name, ctx);
};

export { run, ssr, siteStats };
