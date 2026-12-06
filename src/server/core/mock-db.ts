import { once } from './singleton';
import type { CollectionHandle, DeleteResult, Filter, FindOpts, Row, SortSpec, UpdateResult } from './db';

interface IndexDef {
  name: string;
  keys: Record<string, 1 | -1>;
  unique: boolean;
  partialFilterExpression?: Filter;
  sparse?: boolean;
}

interface MockStore {
  seq: Record<string, number>;
  cols: Map<string, Row[]>;
  indexes: Map<string, IndexDef[]>;
}

function seedProducts(): Row[] {
  const now = new Date();
  const items: Array<Partial<Row> & { id: number; premku_id: number; name: string; slug: string; category: string; cost: number; price: number; stock: number; description: string }> = [
    { id: 1, premku_id: 101, slug: 'spotify-premium-1-bulan', name: 'Spotify Premium 1 Bulan', category: 'Musik & Streaming', cost: 18000, price: 22000, stock: 25, description: 'Akun Spotify Premium individual 1 bulan, bebas iklan, kualitas audio tinggi.' },
    { id: 2, premku_id: 102, slug: 'netflix-premium-uhd-1-bulan', name: 'Netflix Premium UHD 1 Bulan', category: 'Video & Hiburan', cost: 32000, price: 38000, stock: 14, description: 'Profile private Netflix 4K UHD 1 bulan, garansi penuh selama masa aktif.' },
    { id: 3, premku_id: 103, slug: 'youtube-premium-1-bulan', name: 'YouTube Premium 1 Bulan', category: 'Video & Hiburan', cost: 12000, price: 15000, stock: 40, description: 'YouTube bebas iklan + YouTube Music Premium selama 1 bulan penuh.' },
    { id: 4, premku_id: 104, slug: 'canva-pro-1-tahun', name: 'Canva Pro 1 Tahun', category: 'Desain & Editing', cost: 20000, price: 25000, stock: 30, description: 'Akses seluruh template, font, dan aset Canva Pro selama 1 tahun.' },
    { id: 5, premku_id: 105, slug: 'capcut-pro-1-bulan', name: 'CapCut Pro 1 Bulan', category: 'Desain & Editing', cost: 22000, price: 27000, stock: 18, description: 'Editing video tanpa watermark dan fitur efek pro lengkap 1 bulan.' },
    { id: 6, premku_id: 106, slug: 'alight-motion-pro-1-tahun', name: 'Alight Motion Pro 1 Tahun', category: 'Desain & Editing', cost: 14000, price: 18000, stock: 22, description: 'Preset XML, efek pro, dan ekspor tanpa watermark selama 1 tahun.' },
    { id: 7, premku_id: 107, slug: 'chatgpt-plus-1-bulan', name: 'ChatGPT Plus 1 Bulan', category: 'AI & Produktivitas', cost: 38000, price: 45000, stock: 9, description: 'Akses model GPT terbaru dengan batas penggunaan lebih tinggi selama 1 bulan.' },
    { id: 8, premku_id: 108, slug: 'disney-hotstar-1-bulan', name: 'Disney+ Hotstar 1 Bulan', category: 'Video & Hiburan', cost: 24000, price: 29000, stock: 12, description: 'Nonton film Marvel, Pixar, dan serial eksklusif kualitas HD/4K.' },
  ];
  return items.map((p) => ({
    ...p,
    image_url: '/icon.webp',
    price_locked: 0,
    stock_synced_at: now,
    active: 1,
    created_at: now,
    updated_at: now,
  }));
}

function getStore(): MockStore {
  return once('mock.mongo.store', () => {
    const now = new Date();
    const demoUser: Row = {
      id: 1,
      username: 'demo',
      email: 'demo@nivo.local',
      name: 'Pelanggan Demo',
      password_hash: '!',
      role: 'user',
      status: 'active',
      balance: 0,
      failed_logins: 0,
      locked_until: null,
      last_login_at: now,
      totp_secret_enc: null,
      totp_enabled: 0,
      totp_last_step: null,
      google_sub: null,
      created_at: now,
      updated_at: now,
    };
    const products = seedProducts();
    const demoOrder: Row = {
      id: 1,
      order_no: 'PT261128DEMO01',
      user_id: 1,
      product_id: 1,
      product_name: 'Spotify Premium 1 Bulan',
      qty: 1,
      unit_price: 22000,
      total: 22000,
      pay_method: 'qris',
      status: 'success',
      idem_key: 'seed-1',
      premku_ref: 'PT261128DEMO01',
      premku_invoice: 'INV-SEED-1',
      pay_invoice: null,
      pay_qr: null,
      pay_unique: 0,
      amount_due: 22000,
      expires_at: null,
      accounts_enc: null,
      fail_reason: null,
      refunded_at: null,
      attempts: 1,
      last_check_at: now,
      paid_at: now,
      completed_at: now,
      notified_at: now,
      notify_tries: 0,
      created_at: now,
      updated_at: now,
    };
    const cols = new Map<string, Row[]>([
      ['users', [demoUser]],
      ['sessions', []],
      ['password_resets', []],
      ['settings', []],
      ['media', []],
      ['products', products],
      ['orders', [demoOrder]],
      ['deposits', []],
      ['ledger', []],
      ['am_orders', []],
      ['webhook_events', []],
      ['audit_log', []],
      ['recovery_codes', []],
      ['alert_state', []],
      ['schema_migrations', []],
    ]);
    return {
      seq: { users: 1, sessions: 0, password_resets: 0, products: products.length, orders: 1, deposits: 0, ledger: 0, am_orders: 0, webhook_events: 0, audit_log: 0, recovery_codes: 0 },
      cols,
      indexes: new Map(),
    };
  });
}

function getArr(store: MockStore, name: string): Row[] {
  let arr = store.cols.get(name);
  if (!arr) { arr = []; store.cols.set(name, arr); }
  return arr;
}

function cloneVal(v: any): any {
  if (v === null || v === undefined || typeof v !== 'object') return v;
  if (v instanceof Date) return new Date(v.getTime());
  if (Buffer.isBuffer(v)) return Buffer.from(v);
  if (Array.isArray(v)) return v.map(cloneVal);
  const out: Row = {};
  for (const [k, val] of Object.entries(v)) out[k] = cloneVal(val);
  return out;
}

function getPath(obj: any, path: string): any {
  const parts = path.split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}

function setPath(obj: any, path: string, val: any): void {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (cur[p] == null || typeof cur[p] !== 'object') cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = cloneVal(val);
}

function delPath(obj: any, path: string): void {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur == null || typeof cur !== 'object') return;
    cur = cur[parts[i]];
  }
  if (cur && typeof cur === 'object') delete cur[parts[parts.length - 1]];
}

function cmpVal(a: any, b: any): number {
  const av = a instanceof Date ? a.getTime() : a;
  const bv = b instanceof Date ? b.getTime() : b;
  if (av === bv) return 0;
  if (av === null || av === undefined) return -1;
  if (bv === null || bv === undefined) return 1;
  if (typeof av === 'number' && typeof bv === 'number') return av - bv;
  return String(av).localeCompare(String(bv));
}

function eqVal(a: any, b: any): boolean {
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof Date || b instanceof Date) return new Date(a as any).getTime() === new Date(b as any).getTime();
  return a === b;
}

function matchCond(val: any, cond: any): boolean {
  if (cond instanceof RegExp) return typeof val === 'string' && cond.test(val);
  if (cond !== null && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
    const ops = Object.entries(cond);
    const hasOp = ops.some(([k]) => k.startsWith('$'));
    if (hasOp) {
      for (const [op, arg] of ops) {
        if (op === '$eq' && !eqVal(val, arg)) return false;
        else if (op === '$ne' && eqVal(val, arg)) return false;
        else if (op === '$gt' && !(val != null && cmpVal(val, arg) > 0)) return false;
        else if (op === '$gte' && !(val != null && cmpVal(val, arg) >= 0)) return false;
        else if (op === '$lt' && !(val != null && cmpVal(val, arg) < 0)) return false;
        else if (op === '$lte' && !(val != null && cmpVal(val, arg) <= 0)) return false;
        else if (op === '$in' && !(Array.isArray(arg) && arg.some((x) => eqVal(val, x)))) return false;
        else if (op === '$nin' && Array.isArray(arg) && arg.some((x) => eqVal(val, x))) return false;
        else if (op === '$exists') {
          const exists = val !== undefined;
          if (Boolean(arg) !== exists) return false;
        } else if (op === '$type') {
          if (arg === 'string' && typeof val !== 'string') return false;
          if (arg === 'number' && typeof val !== 'number') return false;
        } else if (op === '$regex') {
          const flags = typeof (cond as any).$options === 'string' ? (cond as any).$options : '';
          const re = arg instanceof RegExp ? arg : new RegExp(String(arg), flags);
          if (typeof val !== 'string' || !re.test(val)) return false;
        } else if (op === '$options') {
          continue;
        }
      }
      return true;
    }
  }
  if (Array.isArray(val) && !Array.isArray(cond)) return val.some((x) => eqVal(x, cond));
  return eqVal(val, cond);
}

function matches(doc: Row, filter: Filter = {}): boolean {
  for (const [k, cond] of Object.entries(filter)) {
    if (k === '$and') {
      if (!Array.isArray(cond) || !cond.every((f) => matches(doc, f))) return false;
    } else if (k === '$or') {
      if (!Array.isArray(cond) || !cond.some((f) => matches(doc, f))) return false;
    } else if (k === '$nor') {
      if (!Array.isArray(cond) || cond.some((f) => matches(doc, f))) return false;
    } else {
      if (!matchCond(getPath(doc, k), cond)) return false;
    }
  }
  return true;
}

function dupError(colName: string, idx: IndexDef, keys: Row): Error & { code: number; codeName: string; keyPattern: Record<string, number> } {
  const err = new Error(`E11000 duplicate key error collection: mock.${colName} index: ${idx.name} dup key: ${JSON.stringify(keys)}`) as Error & {
    code: number; codeName: string; keyPattern: Record<string, number>;
  };
  err.code = 11000;
  err.codeName = 'DuplicateKey';
  err.keyPattern = Object.fromEntries(Object.keys(idx.keys).map((k) => [k, 1]));
  return err;
}

function checkUnique(store: MockStore, colName: string, doc: Row, ignoreSelf?: Row): void {
  const idxs = (store.indexes.get(colName) || []).filter((i) => i.unique);
  const arr = getArr(store, colName);
  for (const idx of idxs) {
    if (idx.partialFilterExpression && !matches(doc, idx.partialFilterExpression)) continue;
    const fields = Object.keys(idx.keys);
    if (idx.sparse && fields.every((f) => getPath(doc, f) == null)) continue;
    for (const existing of arr) {
      if (existing === ignoreSelf) continue;
      if (idx.partialFilterExpression && !matches(existing, idx.partialFilterExpression)) continue;
      if (idx.sparse && fields.every((f) => getPath(existing, f) == null)) continue;
      if (fields.every((f) => eqVal(getPath(existing, f), getPath(doc, f)))) {
        const vals = Object.fromEntries(fields.map((f) => [f, getPath(doc, f)]));
        throw dupError(colName, idx, vals);
      }
    }
  }
}

function applyUpdate(doc: Row, update: Record<string, any>, isInsert = false): Row {
  const next = cloneVal(doc);
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set)) setPath(next, k, v);
  }
  if (isInsert && update.$setOnInsert) {
    for (const [k, v] of Object.entries(update.$setOnInsert)) setPath(next, k, v);
  }
  if (update.$inc) {
    for (const [k, v] of Object.entries(update.$inc)) {
      const cur = Number(getPath(next, k) ?? 0);
      setPath(next, k, cur + Number(v));
    }
  }
  if (update.$unset) {
    for (const k of Object.keys(update.$unset)) delPath(next, k);
  }
  return next;
}

function sortDocs(docs: Row[], sort?: SortSpec): Row[] {
  if (!sort) return docs;
  const entries = Object.entries(sort);
  if (!entries.length) return docs;
  return docs.slice().sort((a, b) => {
    for (const [k, dir] of entries) {
      const c = cmpVal(getPath(a, k), getPath(b, k));
      if (c !== 0) return c * (dir < 0 ? -1 : 1);
    }
    return 0;
  });
}

function projectDoc(doc: Row, proj?: Record<string, 0 | 1>): Row {
  if (!proj) return cloneVal(doc);
  const entries = Object.entries(proj);
  if (!entries.length) return cloneVal(doc);
  const hasInc = entries.some(([, v]) => v === 1);
  if (hasInc) {
    const out: Row = {};
    for (const [k, v] of entries) if (v === 1 && doc[k] !== undefined) out[k] = cloneVal(doc[k]);
    return out;
  }
  const out = cloneVal(doc);
  for (const [k, v] of entries) if (v === 0) delete out[k];
  return out;
}

function evalExpr(doc: Row, expr: any): any {
  if (typeof expr === 'number') return expr;
  if (typeof expr === 'string') return expr.startsWith('$') ? getPath(doc, expr.slice(1)) : expr;
  if (expr && typeof expr === 'object') {
    if ('$abs' in expr) return Math.abs(Number(evalExpr(doc, expr.$abs)) || 0);
    if ('$cond' in expr) {
      const [cond, tVal, fVal] = expr.$cond;
      let ok = false;
      if (cond && typeof cond === 'object') {
        if ('$eq' in cond) {
          const [a, b] = cond.$eq;
          ok = eqVal(evalExpr(doc, a), evalExpr(doc, b));
        } else if ('$gt' in cond) {
          const [a, b] = cond.$gt;
          ok = cmpVal(evalExpr(doc, a), evalExpr(doc, b)) > 0;
        }
      }
      return ok ? evalExpr(doc, tVal) : evalExpr(doc, fVal);
    }
  }
  return 0;
}

export function mockCollection(name: string): CollectionHandle {
  const store = getStore();
  return {
    async findOne(filter: Filter = {}, opts?: Pick<FindOpts, 'sort' | 'projection'>): Promise<Row | null> {
      let rows = getArr(store, name).filter((d) => matches(d, filter));
      if (opts?.sort) rows = sortDocs(rows, opts.sort);
      return rows.length ? projectDoc(rows[0], opts?.projection) : null;
    },
    async findMany(filter: Filter = {}, opts?: FindOpts): Promise<Row[]> {
      let rows = getArr(store, name).filter((d) => matches(d, filter));
      if (opts?.sort) rows = sortDocs(rows, opts.sort);
      const skip = opts?.skip || 0;
      const lim = opts?.limit !== undefined ? opts.limit : rows.length;
      return rows.slice(skip, skip + lim).map((d) => projectDoc(d, opts?.projection));
    },
    async countDocuments(filter: Filter = {}): Promise<number> {
      return getArr(store, name).filter((d) => matches(d, filter)).length;
    },
    async insertOne(doc: Row): Promise<{ insertedId: any }> {
      const copy = cloneVal(doc);
      checkUnique(store, name, copy);
      getArr(store, name).push(copy);
      return { insertedId: copy.id ?? copy.k ?? copy._id ?? null };
    },
    async updateOne(filter: Filter, update: Record<string, any>, opts?: { upsert?: boolean }): Promise<UpdateResult> {
      const arr = getArr(store, name);
      const idx = arr.findIndex((d) => matches(d, filter));
      if (idx === -1) {
        if (!opts?.upsert) return { matchedCount: 0, modifiedCount: 0 };
        const base: Row = {};
        for (const [k, v] of Object.entries(filter)) if (!k.startsWith('$') && (v == null || typeof v !== 'object' || v instanceof Date)) base[k] = v;
        const inserted = applyUpdate(base, update, true);
        checkUnique(store, name, inserted);
        arr.push(inserted);
        return { matchedCount: 0, modifiedCount: 1 };
      }
      const next = applyUpdate(arr[idx], update, false);
      checkUnique(store, name, next, arr[idx]);
      arr[idx] = next;
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async updateMany(filter: Filter, update: Record<string, any>): Promise<UpdateResult> {
      const arr = getArr(store, name);
      let matched = 0;
      for (let i = 0; i < arr.length; i++) {
        if (!matches(arr[i], filter)) continue;
        matched++;
        const next = applyUpdate(arr[i], update, false);
        checkUnique(store, name, next, arr[i]);
        arr[i] = next;
      }
      return { matchedCount: matched, modifiedCount: matched };
    },
    async deleteOne(filter: Filter): Promise<DeleteResult> {
      const arr = getArr(store, name);
      const idx = arr.findIndex((d) => matches(d, filter));
      if (idx === -1) return { deletedCount: 0 };
      arr.splice(idx, 1);
      return { deletedCount: 1 };
    },
    async deleteMany(filter: Filter): Promise<DeleteResult> {
      const arr = getArr(store, name);
      const keep = arr.filter((d) => !matches(d, filter));
      const deletedCount = arr.length - keep.length;
      store.cols.set(name, keep);
      return { deletedCount };
    },
    async distinct<T = any>(field: string, filter: Filter = {}): Promise<T[]> {
      const seen = new Set<any>();
      for (const d of getArr(store, name)) {
        if (!matches(d, filter)) continue;
        const v = getPath(d, field);
        if (v !== undefined) seen.add(v);
      }
      return Array.from(seen) as T[];
    },
    async aggregate<T = Row>(pipeline: Record<string, any>[]): Promise<T[]> {
      let rows = getArr(store, name).map(cloneVal);
      for (const stage of pipeline) {
        if (stage.$match) {
          rows = rows.filter((d) => matches(d, stage.$match));
        } else if (stage.$group) {
          const { _id, ...accs } = stage.$group;
          const groups = new Map<string, { key: any; docs: Row[] }>();
          for (const d of rows) {
            const keyVal = _id === null ? null : typeof _id === 'string' && _id.startsWith('$') ? getPath(d, _id.slice(1)) : _id;
            const mapKey = JSON.stringify(keyVal);
            let g = groups.get(mapKey);
            if (!g) { g = { key: keyVal, docs: [] }; groups.set(mapKey, g); }
            g.docs.push(d);
          }
          rows = Array.from(groups.values()).map((g) => {
            const out: Row = { _id: g.key };
            for (const [field, spec] of Object.entries(accs as Record<string, any>)) {
              if (spec && typeof spec === 'object' && '$sum' in spec) {
                out[field] = g.docs.reduce((acc, d) => acc + (Number(evalExpr(d, spec.$sum)) || 0), 0);
              }
            }
            return out;
          });
        } else if (stage.$sort) {
          rows = sortDocs(rows, stage.$sort);
        } else if (stage.$skip) {
          rows = rows.slice(Number(stage.$skip) || 0);
        } else if (stage.$limit) {
          rows = rows.slice(0, Number(stage.$limit) || 0);
        }
      }
      return rows as unknown as T[];
    },
    async createIndex(keys: Record<string, 1 | -1>, opts: Record<string, any> = {}): Promise<void> {
      const list = store.indexes.get(name) || [];
      const idxName = String(opts.name || Object.keys(keys).join('_'));
      if (!list.some((x) => x.name === idxName)) {
        list.push({
          name: idxName,
          keys,
          unique: Boolean(opts.unique),
          partialFilterExpression: opts.partialFilterExpression,
          sparse: Boolean(opts.sparse),
        });
        store.indexes.set(name, list);
      }
    },
  };
}

export async function mockNextSeq(name: string): Promise<number> {
  const s = getStore();
  s.seq[name] = (s.seq[name] || 0) + 1;
  return s.seq[name];
}

export interface MockSnapshot {
  seq: Record<string, number>;
  cols: Map<string, Row[]>;
}

export function mockSnapshot(): MockSnapshot {
  const s = getStore();
  const cols = new Map<string, Row[]>();
  for (const [k, arr] of s.cols.entries()) cols.set(k, arr.map(cloneVal));
  return { seq: { ...s.seq }, cols };
}

export function mockRestore(snap: MockSnapshot): void {
  const s = getStore();
  s.seq = snap.seq;
  s.cols.clear();
  for (const [k, arr] of snap.cols.entries()) s.cols.set(k, arr);
}
