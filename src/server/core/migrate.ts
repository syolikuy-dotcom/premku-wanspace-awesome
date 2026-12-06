import * as db from './db';
import * as log from './logger';

interface IndexSpec {
  col: string;
  keys: Record<string, 1 | -1>;
  opts: Record<string, any>;
}

const INDEXES: IndexSpec[] = [
  // users
  { col: 'users', keys: { id: 1 }, opts: { unique: true, name: 'uq_users_id' } },
  { col: 'users', keys: { username: 1 }, opts: { unique: true, name: 'uq_users_username' } },
  { col: 'users', keys: { email: 1 }, opts: { unique: true, name: 'uq_users_email' } },
  { col: 'users', keys: { google_sub: 1 }, opts: { unique: true, name: 'uq_users_google_sub', partialFilterExpression: { google_sub: { $type: 'string' } } } },

  // sessions
  { col: 'sessions', keys: { id: 1 }, opts: { unique: true, name: 'uq_sessions_id' } },
  { col: 'sessions', keys: { token_hash: 1 }, opts: { unique: true, name: 'uq_sessions_token' } },
  { col: 'sessions', keys: { user_id: 1, id: -1 }, opts: { name: 'ix_sessions_user' } },
  { col: 'sessions', keys: { expires_at: 1 }, opts: { name: 'ix_sessions_exp' } },
  { col: 'sessions', keys: { last_seen_at: 1 }, opts: { name: 'ix_sessions_seen' } },

  // password_resets
  { col: 'password_resets', keys: { id: 1 }, opts: { unique: true, name: 'uq_resets_id' } },
  { col: 'password_resets', keys: { token_hash: 1 }, opts: { unique: true, name: 'uq_resets_token' } },
  { col: 'password_resets', keys: { user_id: 1, created_at: -1 }, opts: { name: 'ix_resets_user' } },

  // settings & media
  { col: 'settings', keys: { k: 1 }, opts: { unique: true, name: 'uq_settings_k' } },
  { col: 'media', keys: { id: 1 }, opts: { unique: true, name: 'uq_media_id' } },

  // products
  { col: 'products', keys: { id: 1 }, opts: { unique: true, name: 'uq_products_id' } },
  { col: 'products', keys: { slug: 1 }, opts: { unique: true, name: 'uq_products_slug' } },
  { col: 'products', keys: { premku_id: 1 }, opts: { unique: true, name: 'uq_products_premku', partialFilterExpression: { premku_id: { $type: 'number' } } } },
  { col: 'products', keys: { active: 1, category: 1 }, opts: { name: 'ix_products_list' } },
  { col: 'products', keys: { active: 1, id: -1 }, opts: { name: 'ix_products_active_id' } },

  // orders
  { col: 'orders', keys: { id: 1 }, opts: { unique: true, name: 'uq_orders_id' } },
  { col: 'orders', keys: { order_no: 1 }, opts: { unique: true, name: 'uq_orders_no' } },
  { col: 'orders', keys: { user_id: 1, idem_key: 1 }, opts: { unique: true, name: 'uq_orders_idem' } },
  { col: 'orders', keys: { premku_ref: 1 }, opts: { unique: true, name: 'uq_orders_ref' } },
  { col: 'orders', keys: { pay_invoice: 1 }, opts: { unique: true, name: 'uq_orders_pay_invoice', partialFilterExpression: { pay_invoice: { $type: 'string' } } } },
  { col: 'orders', keys: { user_id: 1, status: 1, id: -1 }, opts: { name: 'ix_orders_user_status' } },
  { col: 'orders', keys: { status: 1, expires_at: 1 }, opts: { name: 'ix_orders_status' } },
  { col: 'orders', keys: { status: 1, completed_at: -1 }, opts: { name: 'ix_orders_done' } },

  // deposits
  { col: 'deposits', keys: { id: 1 }, opts: { unique: true, name: 'uq_deposits_id' } },
  { col: 'deposits', keys: { deposit_no: 1 }, opts: { unique: true, name: 'uq_deposits_no' } },
  { col: 'deposits', keys: { user_id: 1, idem_key: 1 }, opts: { unique: true, name: 'uq_deposits_idem' } },
  { col: 'deposits', keys: { pay_invoice: 1 }, opts: { unique: true, name: 'uq_deposits_pay_invoice', partialFilterExpression: { pay_invoice: { $type: 'string' } } } },
  { col: 'deposits', keys: { user_id: 1, id: -1 }, opts: { name: 'ix_deposits_user' } },
  { col: 'deposits', keys: { status: 1, expires_at: 1 }, opts: { name: 'ix_deposits_status' } },

  // ledger
  { col: 'ledger', keys: { id: 1 }, opts: { unique: true, name: 'uq_ledger_id' } },
  { col: 'ledger', keys: { ref_type: 1, ref_id: 1, type: 1 }, opts: { unique: true, name: 'uq_ledger_ref' } },
  { col: 'ledger', keys: { user_id: 1, created_at: -1 }, opts: { name: 'ix_ledger_user' } },

  // am_orders
  { col: 'am_orders', keys: { id: 1 }, opts: { unique: true, name: 'uq_am_id' } },
  { col: 'am_orders', keys: { order_no: 1 }, opts: { unique: true, name: 'uq_am_no' } },
  { col: 'am_orders', keys: { user_id: 1, idem_key: 1 }, opts: { unique: true, name: 'uq_am_idem' } },
  { col: 'am_orders', keys: { user_id: 1, id: -1 }, opts: { name: 'ix_am_user' } },
  { col: 'am_orders', keys: { status: 1 }, opts: { name: 'ix_am_status' } },

  // webhook_events, audit_log, recovery_codes, alert_state
  { col: 'webhook_events', keys: { dedupe_key: 1 }, opts: { unique: true, name: 'uq_webhook_dedupe' } },
  { col: 'audit_log', keys: { user_id: 1, created_at: -1 }, opts: { name: 'ix_audit_user' } },
  { col: 'audit_log', keys: { action: 1, created_at: -1 }, opts: { name: 'ix_audit_action' } },
  { col: 'recovery_codes', keys: { user_id: 1, code_hash: 1 }, opts: { unique: true, name: 'uq_recovery' } },
  { col: 'alert_state', keys: { k: 1 }, opts: { unique: true, name: 'uq_alert_k' } },
];

const MIGRATION_VERSION = 'mongo_indexes_v2';

async function run() {
  const migCol = db.rawCollection('schema_migrations');
  const existing = await migCol.findOne({ id: 1 }, { projection: { name: 1 } }).catch(() => null);
  if (existing && existing.name === MIGRATION_VERSION) return;

  await Promise.all(
    INDEXES.map((ix) =>
      db.rawCollection(ix.col).createIndex(ix.keys, ix.opts).catch((e: any) => {
        log.warn('indeks MongoDB dilewati', { col: ix.col, name: ix.opts.name, msg: e?.message });
      }),
    ),
  );
  await migCol.updateOne(
    { id: 1 },
    { $set: { id: 1, name: MIGRATION_VERSION, applied_at: new Date() } },
    { upsert: true },
  );
}

export { run };
