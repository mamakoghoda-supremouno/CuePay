import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import type { DatabaseSync as NodeDatabaseSync } from "node:sqlite";
import { hashPassword } from "@/lib/crypto";

const globalForDb = globalThis as unknown as {
  __cuepayHouseDb?: NodeDatabaseSync;
  __cuepayHouseDbPath?: string;
  __cuepayForceSqliteInMemory?: boolean;
};

export const PLATFORM_OWNER_NAME = "Hridaya Adhikari";
export const PLATFORM_OWNER_EMAIL = "hridayaadhikari700@gmail.com";

export function isServerlessRuntime(): boolean {
  return Boolean(
    process.env.NETLIFY ||
      process.env.VERCEL ||
      process.env.CF_PAGES ||
      process.env.CLOUDFLARE_WORKERS ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.LAMBDA_TASK_ROOT ||
      (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers")
  );
}

export function isSqliteForcedForTests(): boolean {
  return Boolean(globalForDb.__cuepayForceSqliteInMemory);
}

export function getSqliteDbPath(): string {
  if (process.env.CUEPAY_SQLITE_PATH) {
    return process.env.CUEPAY_SQLITE_PATH;
  }
  if (process.env.QPAY_SQLITE_PATH) {
    return process.env.QPAY_SQLITE_PATH;
  }
  if (isServerlessRuntime() || process.env.NODE_ENV === "production") {
    throw new Error(
      "Local SQLite storage is disabled in production/serverless environments. Configure Cloud Firestore (NEXT_PUBLIC_FIREBASE_*) environment variables."
    );
  }
  // Strict offline-dev fallback: always use os.tmpdir(), NEVER process.cwd() / /var/task
  const tmpDir = path.join(os.tmpdir(), "cuepay-data");
  if (!fs.existsSync(tmpDir)) {
    fs.mkdirSync(tmpDir, { recursive: true });
  }
  return path.join(tmpDir, "cuepay.sqlite");
}

function loadDatabaseSyncClass(): typeof NodeDatabaseSync {
  // Lazy require so serverless runtimes using Firestore never touch node:sqlite
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require("node:sqlite") as { DatabaseSync: typeof NodeDatabaseSync };
  return mod.DatabaseSync;
}

export function getDb(): NodeDatabaseSync {
  const targetPath = getSqliteDbPath();
  if (globalForDb.__cuepayHouseDb && globalForDb.__cuepayHouseDbPath === targetPath) {
    return globalForDb.__cuepayHouseDb;
  }
  if (globalForDb.__cuepayHouseDb) {
    try {
      globalForDb.__cuepayHouseDb.close();
    } catch {
      // ignore
    }
  }
  if (targetPath !== ":memory:") {
    if (isServerlessRuntime()) {
      throw new Error(
        "Refusing to open filesystem SQLite in serverless runtime. Use Cloud Firestore."
      );
    }
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const DatabaseSync = loadDatabaseSyncClass();
  const db = new DatabaseSync(targetPath);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  initializeSchema(db);
  seedPlatformOwnerOnly(db);

  globalForDb.__cuepayHouseDb = db;
  globalForDb.__cuepayHouseDbPath = targetPath;
  return db;
}

export function resetDbForTests(customPath = ":memory:") {
  process.env.CUEPAY_SQLITE_PATH = customPath;
  globalForDb.__cuepayForceSqliteInMemory = customPath === ":memory:";
  if (globalForDb.__cuepayHouseDb) {
    try {
      globalForDb.__cuepayHouseDb.close();
    } catch {
      // ignore
    }
    globalForDb.__cuepayHouseDb = undefined;
    globalForDb.__cuepayHouseDbPath = undefined;
  }
  return getDb();
}

export function withTransaction<T>(fn: (db: NodeDatabaseSync) => T): T {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE;");
  try {
    const result = fn(db);
    db.exec("COMMIT;");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // ignore
    }
    throw err;
  }
}

function ensureColumn(db: NodeDatabaseSync, table: string, column: string, definition: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

function initializeSchema(db: NodeDatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS house_clubs (
      id TEXT PRIMARY KEY,
      club_slug TEXT UNIQUE NOT NULL,
      club_name TEXT NOT NULL,
      active_table_count INTEGER NOT NULL DEFAULT 5 CHECK (active_table_count >= 1 AND active_table_count <= 50),
      rate_per_minute_paisa INTEGER NOT NULL DEFAULT 500 CHECK (rate_per_minute_paisa >= 0),
      rate_per_frame_paisa INTEGER NOT NULL DEFAULT 5000 CHECK (rate_per_frame_paisa >= 0),
      esewa_qr_image TEXT,
      khalti_qr_image TEXT,
      bank_qr_image TEXT,
      theme TEXT NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark', 'gray', 'light')),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE TABLE IF NOT EXISTS house_accounts (
      id TEXT PRIMARY KEY,
      club_id TEXT REFERENCES house_clubs(id) ON DELETE SET NULL,
      username TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT UNIQUE,
      phone TEXT,
      club_name TEXT,
      password_hash TEXT NOT NULL,
      password_set INTEGER NOT NULL DEFAULT 0,
      session_version INTEGER NOT NULL DEFAULT 1,
      role TEXT NOT NULL CHECK (role IN ('platform_owner', 'manager', 'waiter')) DEFAULT 'manager',
      status TEXT NOT NULL CHECK (status IN ('pending', 'pending_verification', 'active', 'suspended')) DEFAULT 'pending_verification',
      subscription_tier TEXT NOT NULL DEFAULT 'none' CHECK (subscription_tier IN ('none', 'trial', 'paid')),
      approved_at TEXT,
      approved_by TEXT,
      subscription_expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE INDEX IF NOT EXISTS idx_house_accounts_status ON house_accounts(status);
    CREATE INDEX IF NOT EXISTS idx_house_accounts_club ON house_accounts(club_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_house_accounts_username_lower ON house_accounts(lower(username));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_house_accounts_email_lower ON house_accounts(lower(email)) WHERE email IS NOT NULL;

    CREATE TABLE IF NOT EXISTS house_tables (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES house_clubs(id) ON DELETE CASCADE,
      table_number INTEGER NOT NULL,
      table_code TEXT NOT NULL,
      name TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('snooker', 'pool')) DEFAULT 'snooker',
      status TEXT NOT NULL CHECK (status IN ('available', 'active', 'awaiting_payment')) DEFAULT 'available',
      is_visible INTEGER NOT NULL DEFAULT 1,
      custom_rate_per_minute_paisa INTEGER,
      custom_rate_per_frame_paisa INTEGER,
      custom_qr_image TEXT,
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      UNIQUE(club_id, table_number),
      UNIQUE(club_id, table_code)
    );

    CREATE INDEX IF NOT EXISTS idx_house_tables_club ON house_tables(club_id);

    CREATE TABLE IF NOT EXISTS house_sessions (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES house_clubs(id) ON DELETE CASCADE,
      table_id TEXT NOT NULL REFERENCES house_tables(id) ON DELETE CASCADE,
      session_token_hash TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'awaiting_payment', 'paid')) DEFAULT 'active',
      mode TEXT NOT NULL CHECK (mode IN ('snooker', 'pool')) DEFAULT 'snooker',
      billing_type TEXT NOT NULL CHECK (billing_type IN ('minute', 'frame')) DEFAULT 'minute',
      session_number INTEGER NOT NULL DEFAULT 1,
      player_count INTEGER NOT NULL DEFAULT 2 CHECK (player_count >= 1 AND player_count <= 20),
      rate_per_minute_paisa INTEGER NOT NULL,
      rate_per_frame_paisa INTEGER NOT NULL DEFAULT 5000,
      frames_played INTEGER NOT NULL DEFAULT 1,
      menu_items_json TEXT NOT NULL DEFAULT '[]',
      menu_subtotal_paisa INTEGER NOT NULL DEFAULT 0,
      play_fee_paisa INTEGER,
      started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      started_at_ms INTEGER,
      end_requested_at TEXT,
      ended_at TEXT,
      duration_seconds INTEGER,
      final_amount_paisa INTEGER,
      payment_method TEXT CHECK (payment_method IN ('khalti', 'esewa', 'bank_qr', 'qr', 'cash', 'credit', 'split')),
      paid_now_paisa INTEGER,
      paid_now_method TEXT,
      credit_amount_paisa INTEGER,
      settled_by_account_id TEXT,
      settled_by_name TEXT,
      paid_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_house_one_open_session_per_table
      ON house_sessions(table_id)
      WHERE status IN ('active', 'awaiting_payment');

    CREATE INDEX IF NOT EXISTS idx_house_sessions_club ON house_sessions(club_id);
    CREATE INDEX IF NOT EXISTS idx_house_sessions_status ON house_sessions(status);
    CREATE INDEX IF NOT EXISTS idx_house_sessions_paid_at ON house_sessions(paid_at DESC);

    CREATE TABLE IF NOT EXISTS email_otps (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      purpose TEXT NOT NULL CHECK (purpose IN ('manager_login', 'owner_login')),
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE INDEX IF NOT EXISTS idx_email_otps_lookup ON email_otps(lower(email), purpose, created_at DESC);

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES house_clubs(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      device_type TEXT NOT NULL DEFAULT 'desktop',
      user_agent TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_club ON push_subscriptions(club_id);

    CREATE TABLE IF NOT EXISTS credit_customers (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES house_clubs(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      name_lower TEXT NOT NULL,
      phone TEXT,
      total_credit_paisa INTEGER NOT NULL DEFAULT 0,
      total_paid_paisa INTEGER NOT NULL DEFAULT 0,
      balance_paisa INTEGER NOT NULL DEFAULT 0,
      entry_count INTEGER NOT NULL DEFAULT 0,
      last_activity_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE INDEX IF NOT EXISTS idx_credit_customers_club ON credit_customers(club_id);

    CREATE TABLE IF NOT EXISTS credit_entries (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES house_clubs(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES credit_customers(id) ON DELETE CASCADE,
      customer_name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('credit_bill', 'payment')),
      amount_paisa INTEGER NOT NULL,
      previous_balance_paisa INTEGER NOT NULL DEFAULT 0,
      balance_after_paisa INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      recorded_by_name TEXT,
      authorized_by TEXT,
      note TEXT,
      session_id TEXT,
      session_number INTEGER,
      table_id TEXT,
      table_name TEXT,
      mode TEXT,
      billing_type TEXT,
      duration_seconds INTEGER,
      rate_per_minute_paisa INTEGER,
      frames_played INTEGER,
      rate_per_frame_paisa INTEGER,
      menu_items_json TEXT NOT NULL DEFAULT '[]',
      menu_subtotal_paisa INTEGER NOT NULL DEFAULT 0,
      play_fee_paisa INTEGER NOT NULL DEFAULT 0,
      payment_method TEXT,
      total_bill_paisa INTEGER,
      paid_now_paisa INTEGER,
      paid_now_method TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_credit_entries_customer ON credit_entries(club_id, customer_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS club_expenses (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES house_clubs(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      item TEXT NOT NULL DEFAULT '',
      amount_paisa INTEGER NOT NULL DEFAULT 0,
      expense_date TEXT NOT NULL,
      recorded_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE INDEX IF NOT EXISTS idx_club_expenses_club_date ON club_expenses(club_id, expense_date DESC);
  `);

  ensureColumn(db, "house_clubs", "rate_per_frame_paisa", "INTEGER NOT NULL DEFAULT 5000");
  ensureColumn(db, "house_clubs", "esewa_qr_image", "TEXT");
  ensureColumn(db, "house_clubs", "khalti_qr_image", "TEXT");
  ensureColumn(db, "house_clubs", "bank_qr_image", "TEXT");
  ensureColumn(db, "house_accounts", "password_set", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "house_accounts", "session_version", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "house_accounts", "subscription_tier", "TEXT NOT NULL DEFAULT 'none'");
  ensureColumn(db, "house_tables", "mode", "TEXT NOT NULL DEFAULT 'snooker'");
  ensureColumn(db, "house_tables", "custom_rate_per_frame_paisa", "INTEGER");
  ensureColumn(db, "house_sessions", "mode", "TEXT NOT NULL DEFAULT 'snooker'");
  ensureColumn(db, "house_sessions", "billing_type", "TEXT NOT NULL DEFAULT 'minute'");
  ensureColumn(db, "house_sessions", "session_number", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "house_sessions", "rate_per_frame_paisa", "INTEGER NOT NULL DEFAULT 5000");
  ensureColumn(db, "house_sessions", "frames_played", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "house_sessions", "menu_items_json", "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, "house_sessions", "menu_subtotal_paisa", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "house_sessions", "play_fee_paisa", "INTEGER");
  ensureColumn(db, "house_sessions", "started_at_ms", "INTEGER");
  ensureColumn(db, "house_sessions", "end_requested_at", "TEXT");
  ensureColumn(db, "push_subscriptions", "device_type", "TEXT NOT NULL DEFAULT 'desktop'");
  ensureColumn(db, "credit_entries", "previous_balance_paisa", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "credit_entries", "authorized_by", "TEXT");
  ensureColumn(db, "credit_entries", "total_bill_paisa", "INTEGER");
  ensureColumn(db, "credit_entries", "paid_now_paisa", "INTEGER");
  ensureColumn(db, "credit_entries", "paid_now_method", "TEXT");
  ensureColumn(db, "house_sessions", "paid_now_paisa", "INTEGER");
  ensureColumn(db, "house_sessions", "paid_now_method", "TEXT");
  ensureColumn(db, "house_sessions", "credit_amount_paisa", "INTEGER");
}

function seedPlatformOwnerOnly(db: NodeDatabaseSync) {
  const ownerEmail = (
    process.env.ADMIN_OWNER_EMAIL ||
    process.env.CUEPAY_OWNER_EMAIL ||
    PLATFORM_OWNER_EMAIL
  )
    .trim()
    .toLowerCase();

  const existingOwner = db
    .prepare("SELECT id, club_name FROM house_accounts WHERE lower(email) = ? OR role = 'platform_owner' LIMIT 1")
    .get(ownerEmail) as { id: string; club_name: string | null } | undefined;

  if (!existingOwner) {
    const nowIso = new Date().toISOString();
    const randomOwnerSecret = crypto.randomBytes(32).toString("hex");
    db.prepare(`
      INSERT INTO house_accounts (
        id, club_id, username, full_name, email, club_name, password_hash, password_set, session_version, role, status, subscription_tier, approved_at, approved_by
      ) VALUES ('owner-hridaya', NULL, 'hridaya_owner', ?, ?, 'CuePay Platform', ?, 0, 1, 'platform_owner', 'active', 'paid', ?, 'system')
    `).run(PLATFORM_OWNER_NAME, ownerEmail, hashPassword(randomOwnerSecret), nowIso);
  } else if (existingOwner.club_name !== "CuePay Platform") {
    db.prepare("UPDATE house_accounts SET club_name = 'CuePay Platform' WHERE id = ?").run(existingOwner.id);
  }
}

export function newId(prefix = "sess"): string {
  return `${prefix}_${crypto.randomUUID()}`;
}
