import { MongoClient } from 'mongodb';
import type { Db as MongoDb } from 'mongodb';
import { config } from './config';
import { once } from './singleton';
import { withLock } from './locks';
import { mockCollection, mockNextSeq, mockRestore, mockSnapshot } from './mock-db';

export type Row = Record<string, any>;
export type Filter = Record<string, any>;
export type SortSpec = Record<string, 1 | -1>;
export interface FindOpts {
  sort?: SortSpec;
  limit?: number;
  skip?: number;
  projection?: Record<string, 0 | 1>;
}
export interface UpdateResult {
  matchedCount: number;
  modifiedCount: number;
}
export interface DeleteResult {
  deletedCount: number;
}
export interface CollectionHandle {
  findOne(filter?: Filter, opts?: Pick<FindOpts, 'sort' | 'projection'>): Promise<Row | null>;
  findMany(filter?: Filter, opts?: FindOpts): Promise<Row[]>;
  countDocuments(filter?: Filter): Promise<number>;
  insertOne(doc: Row): Promise<{ insertedId: any }>;
  updateOne(filter: Filter, update: Record<string, any>, opts?: { upsert?: boolean }): Promise<UpdateResult>;
  updateMany(filter: Filter, update: Record<string, any>): Promise<UpdateResult>;
  deleteOne(filter: Filter): Promise<DeleteResult>;
  deleteMany(filter: Filter): Promise<DeleteResult>;
  distinct<T = any>(field: string, filter?: Filter): Promise<T[]>;
  aggregate<T = Row>(pipeline: Record<string, any>[]): Promise<T[]>;
  createIndex(keys: Record<string, 1 | -1>, opts?: Record<string, any>): Promise<void>;
}
export interface DbSession {
  col(name: string): CollectionHandle;
  nextSeq(name: string): Promise<number>;
}

const state = once('mongo.state', () => ({
  client: null as MongoClient | null,
  db: null as MongoDb | null,
  connecting: null as Promise<MongoDb | null> | null,
  fallbackMock: !config.db.configured,
  warned: false,
  initialized: false,
  initializing: null as Promise<void> | null,
}));

function warnMock(why: string): void {
  state.fallbackMock = true;
  if (state.warned) return;
  state.warned = true;
  console.warn(`[AI Studio] MongoDB not connected (${why}) — using in-memory Mongo store`);
}

function isConnErr(e: any): boolean {
  const msg = String(e?.message || '');
  const code = String(e?.code || '');
  return (
    e?.name === 'MongoServerSelectionError' ||
    e?.name === 'MongoNetworkTimeoutError' ||
    e?.name === 'MongoNetworkError' ||
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === 'ENOTFOUND' ||
    /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|Server selection timed out/i.test(msg)
  );
}

async function getMongoDb(): Promise<MongoDb | null> {
  if (state.fallbackMock || !config.db.configured) {
    if (!config.db.configured) warnMock('MONGODB_URI not set');
    return null;
  }
  if (state.db) return state.db;
  if (state.connecting) return state.connecting;
  state.connecting = (async () => {
    try {
      const client = new MongoClient(config.db.uri, {
        maxPoolSize: config.isVercel ? 5 : 12,
        minPoolSize: config.isVercel ? 0 : 1,
        serverSelectionTimeoutMS: 5000,
        connectTimeoutMS: 5000,
      });
      await client.connect();
      await client.db(config.db.name).command({ ping: 1 });
      state.client = client;
      state.db = client.db(config.db.name);
      return state.db;
    } catch (e: any) {
      warnMock(e?.message || e?.code || 'connection failed');
      return null;
    } finally {
      state.connecting = null;
    }
  })();
  return state.connecting;
}

function wrapMongo(mongoDb: MongoDb, name: string, clientSession?: any): CollectionHandle {
  const c = mongoDb.collection<Row>(name);
  const sOpt = clientSession ? { session: clientSession } : {};
  return {
    async findOne(filter = {}, opts = {}) {
      return (await c.findOne(filter, { ...opts, ...sOpt })) || null;
    },
    async findMany(filter = {}, opts = {}) {
      let cur = c.find(filter, { ...sOpt, ...(opts.projection ? { projection: opts.projection } : {}) });
      if (opts.sort) cur = cur.sort(opts.sort);
      if (opts.skip) cur = cur.skip(opts.skip);
      if (opts.limit !== undefined) cur = cur.limit(opts.limit);
      return cur.toArray();
    },
    async countDocuments(filter = {}) {
      return c.countDocuments(filter, sOpt);
    },
    async insertOne(doc: Row) {
      const r = await c.insertOne(doc, sOpt);
      return { insertedId: r.insertedId };
    },
    async updateOne(filter: Filter, update: Record<string, any>, opts = {}) {
      const r = await c.updateOne(filter, update, { ...opts, ...sOpt });
      return { matchedCount: r.matchedCount, modifiedCount: r.modifiedCount };
    },
    async updateMany(filter: Filter, update: Record<string, any>) {
      const r = await c.updateMany(filter, update, sOpt);
      return { matchedCount: r.matchedCount, modifiedCount: r.modifiedCount };
    },
    async deleteOne(filter: Filter) {
      const r = await c.deleteOne(filter, sOpt);
      return { deletedCount: r.deletedCount };
    },
    async deleteMany(filter: Filter) {
      const r = await c.deleteMany(filter, sOpt);
      return { deletedCount: r.deletedCount };
    },
    async distinct<T = any>(field: string, filter: Filter = {}) {
      return (await c.distinct(field, filter, sOpt)) as T[];
    },
    async aggregate<T = Row>(pipeline: Record<string, any>[]) {
      return (await c.aggregate(pipeline, sOpt).toArray()) as T[];
    },
    async createIndex(keys: Record<string, 1 | -1>, opts = {}) {
      await c.createIndex(keys, opts);
    },
  };
}

function rawCol(name: string, clientSession?: any): CollectionHandle {
  const mock = mockCollection(name);
  const runWith = async <T>(fn: (h: CollectionHandle) => Promise<T>): Promise<T> => {
    const mdb = await getMongoDb();
    if (!mdb) return fn(mock);
    try {
      return await fn(wrapMongo(mdb, name, clientSession));
    } catch (e) {
      if (isConnErr(e)) {
        warnMock((e as any).message || 'lost connection');
        return fn(mock);
      }
      throw e;
    }
  };
  return {
    findOne: (f, o) => runWith((h) => h.findOne(f, o)),
    findMany: (f, o) => runWith((h) => h.findMany(f, o)),
    countDocuments: (f) => runWith((h) => h.countDocuments(f)),
    insertOne: (d) => runWith((h) => h.insertOne(d)),
    updateOne: (f, u, o) => runWith((h) => h.updateOne(f, u, o)),
    updateMany: (f, u) => runWith((h) => h.updateMany(f, u)),
    deleteOne: (f) => runWith((h) => h.deleteOne(f)),
    deleteMany: (f) => runWith((h) => h.deleteMany(f)),
    distinct: (field, f) => runWith((h) => h.distinct(field, f)),
    aggregate: (p) => runWith((h) => h.aggregate(p)),
    createIndex: (k, o) => runWith((h) => h.createIndex(k, o)),
  };
}

async function rawNextSeq(name: string, clientSession?: any): Promise<number> {
  const mdb = await getMongoDb();
  if (!mdb) return mockNextSeq(name);
  try {
    const res = await mdb.collection<{ _id: string; seq: number }>('counters').findOneAndUpdate(
      { _id: name },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after', ...(clientSession ? { session: clientSession } : {}) },
    );
    return Number((res as any)?.seq || 1);
  } catch (e) {
    if (isConnErr(e)) {
      warnMock((e as any).message || 'counter fallback');
      return mockNextSeq(name);
    }
    throw e;
  }
}

export async function ensureInit(): Promise<void> {
  if (state.initialized) return;
  if (state.initializing) return state.initializing;
  state.initializing = (async () => {
    try {
      await getMongoDb();
      const { run } = await import('./migrate');
      await run();
      const { ensureAdmin } = await import('../auth/bootstrap-admin');
      await ensureAdmin();
      const heartbeat = await import('./heartbeat');
      if (!heartbeat.get().lastTickAt) heartbeat.markStarted();
      if (!config.isVercel && process.env.NODE_ENV !== 'test' && process.env.NEXT_PHASE !== 'phase-production-build') {
        const worker = await import('./worker');
        worker.start();
      }
      state.initialized = true;
    } catch (e: any) {
      console.error('[AI Studio] DB lazy init error:', e?.message || e);
    } finally {
      state.initializing = null;
    }
  })();
  return state.initializing;
}

export function col(name: string): CollectionHandle {
  return {
    async findOne(f, o) { await ensureInit(); return rawCol(name).findOne(f, o); },
    async findMany(f, o) { await ensureInit(); return rawCol(name).findMany(f, o); },
    async countDocuments(f) { await ensureInit(); return rawCol(name).countDocuments(f); },
    async insertOne(d) { await ensureInit(); return rawCol(name).insertOne(d); },
    async updateOne(f, u, o) { await ensureInit(); return rawCol(name).updateOne(f, u, o); },
    async updateMany(f, u) { await ensureInit(); return rawCol(name).updateMany(f, u); },
    async deleteOne(f) { await ensureInit(); return rawCol(name).deleteOne(f); },
    async deleteMany(f) { await ensureInit(); return rawCol(name).deleteMany(f); },
    async distinct(field, f) { await ensureInit(); return rawCol(name).distinct(field, f); },
    async aggregate(p) { await ensureInit(); return rawCol(name).aggregate(p); },
    async createIndex(k, o) { return rawCol(name).createIndex(k, o); },
  };
}

export const rawCollection = (name: string): CollectionHandle => rawCol(name);
export const nextSeqRaw = (name: string): Promise<number> => rawNextSeq(name);

export async function nextSeq(name: string): Promise<number> {
  await ensureInit();
  return rawNextSeq(name);
}

export async function tx<T>(fn: (s: DbSession) => Promise<T>): Promise<T> {
  await ensureInit();
  const mdb = await getMongoDb();
  if (!mdb || !state.client) {
    return withLock('mongo-standalone-tx', async () => {
      const snap = mockSnapshot();
      try {
        return await fn({ col: (n) => rawCol(n), nextSeq: (n) => rawNextSeq(n) });
      } catch (e) {
        mockRestore(snap);
        throw e;
      }
    });
  }
  const session = state.client.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn({ col: (n) => rawCol(n, session), nextSeq: (n) => rawNextSeq(n, session) });
    });
    return result;
  } catch (e: any) {
    const msg = String(e?.message || '');
    if (e?.code === 20 || e?.codeName === 'IllegalOperation' || /Transaction numbers are only allowed on a replica set/i.test(msg)) {
      return withLock('mongo-standalone-tx', () => fn({ col: (n) => rawCol(n), nextSeq: (n) => rawNextSeq(n) }));
    }
    throw e;
  } finally {
    await session.endSession().catch(() => {});
  }
}

export async function ping(): Promise<boolean> {
  const mdb = await getMongoDb();
  if (!mdb) return true;
  try {
    await mdb.command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}

export async function close(): Promise<void> {
  if (state.client) {
    await state.client.close().catch(() => {});
    state.client = null;
    state.db = null;
  }
}

export const isMock = (): boolean => state.fallbackMock || !config.db.configured;
