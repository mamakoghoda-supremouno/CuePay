import { isFirebaseConfigured } from "@/lib/firebase";
import { firestoreStore } from "@/lib/db/firestore-store";
import {
  getDb,
  isServerlessRuntime,
  isSqliteForcedForTests,
  withTransaction,
} from "@/lib/db/sqlite";
import {
  mapHouseAccount,
  mapHouseConfig,
  mapSnookerTable,
  mapTableSession,
} from "@/lib/db/index";
import type {
  AccountRole,
  AccountStatus,
  ClubExpense,
  CreditCustomer,
  CreditLedgerEntry,
  CreditRepaymentMethod,
  HouseAccount,
  HouseConfig,
  MenuBillItem,
  OtpPurpose,
  PaidNowMethod,
  PushSubscriptionRecord,
  SessionLiveStatus,
  SettlementMethod,
  SnookerTable,
  SubscriptionTier,
  TableBillingType,
  TableLiveStatus,
  TableMode,
  TableSession,
  ThemeMode,
} from "@/lib/types";
import { normalizeMenuItems } from "@/lib/billing";

export interface StoredAccount extends HouseAccount {
  passwordHash: string;
}

export interface StoredOtp {
  id: string;
  email: string;
  purpose: OtpPurpose;
  codeHash: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: string;
  consumedAt: string | null;
  createdAt: string;
}

export interface CreateAccountInput {
  id: string;
  clubId: string | null;
  username: string;
  fullName: string;
  email: string;
  clubName: string;
  passwordHash: string;
  passwordSet?: boolean;
  role: AccountRole;
}

export interface AccountPatch {
  passwordHash?: string;
  passwordSet?: boolean;
  incrementSessionVersion?: boolean;
  status?: AccountStatus;
  subscriptionTier?: SubscriptionTier;
  approvedAt?: string | null;
  approvedBy?: string | null;
  subscriptionExpiresAt?: string | null;
  clubName?: string | null;
  fullName?: string;
}

export interface ClubPatch {
  clubName?: string;
  clubSlug?: string;
  activeTableCount?: number;
  ratePerMinutePaisa?: number;
  ratePerFramePaisa?: number;
  esewaQrImage?: string | null;
  khaltiQrImage?: string | null;
  bankQrImage?: string | null;
  theme?: ThemeMode;
}

export interface TablePatch {
  name?: string;
  mode?: TableMode;
  status?: TableLiveStatus;
  isVisible?: boolean;
  customRatePerMinutePaisa?: number | null;
  customRatePerFramePaisa?: number | null;
  customQrImage?: string | null;
}

export interface SessionPatch {
  status?: SessionLiveStatus;
  playerCount?: number;
  framesPlayed?: number;
  menuItems?: MenuBillItem[];
  menuSubtotalPaisa?: number;
  playFeePaisa?: number | null;
  endRequestedAt?: string | null;
  endedAt?: string | null;
  durationSeconds?: number | null;
  finalAmountPaisa?: number | null;
  paymentMethod?: SettlementMethod | null;
  paidNowPaisa?: number | null;
  paidNowMethod?: PaidNowMethod | null;
  creditAmountPaisa?: number | null;
  settledByAccountId?: string | null;
  settledByName?: string | null;
  paidAt?: string | null;
}

export interface CreditCustomerPatch {
  name?: string;
  phone?: string | null;
  totalCreditPaisa?: number;
  totalPaidPaisa?: number;
  balancePaisa?: number;
  entryCount?: number;
  lastActivityAt?: string;
}

export interface DataStore {
  getAccountById(id: string, nowMs?: number): Promise<StoredAccount | null>;
  getAccountByEmail(email: string, nowMs?: number): Promise<StoredAccount | null>;
  listManagedAccounts(nowMs?: number): Promise<HouseAccount[]>;
  usernameExists(username: string): Promise<boolean>;
  createAccount(input: CreateAccountInput): Promise<StoredAccount>;
  updateAccount(id: string, patch: AccountPatch, nowMs?: number): Promise<StoredAccount>;
  updateAccountsClubName(clubId: string, clubName: string): Promise<void>;
  deleteAccount(id: string): Promise<{ clubId: string | null; email: string | null }>;
  countAccountsInClub(clubId: string): Promise<number>;

  saveOtp(otp: StoredOtp): Promise<void>;
  getLatestActiveOtp(email: string, purpose: OtpPurpose): Promise<StoredOtp | null>;
  updateOtp(
    email: string,
    purpose: OtpPurpose,
    id: string,
    patch: { attempts?: number; consumedAt?: string | null }
  ): Promise<void>;

  getClubById(clubId: string): Promise<HouseConfig | null>;
  getClubBySlug(clubSlug: string): Promise<HouseConfig | null>;
  clubSlugExists(clubSlug: string, excludeClubId?: string): Promise<boolean>;
  findClubByName(clubName: string): Promise<HouseConfig | null>;
  createClubWithTables(input: {
    id: string;
    clubSlug: string;
    clubName: string;
    tableCount: number;
  }): Promise<HouseConfig>;
  updateClub(clubId: string, patch: ClubPatch): Promise<HouseConfig>;
  deleteClub(clubId: string): Promise<void>;

  listClubTables(clubId: string, includeHidden?: boolean): Promise<SnookerTable[]>;
  getTable(clubId: string | null, tableIdOrCode: string): Promise<SnookerTable | null>;
  updateTable(
    clubId: string,
    tableId: string,
    patch: TablePatch,
    syncExtra?: { endRequestedAt?: string | null; activeSessionId?: string | null },
    knownTable?: SnookerTable
  ): Promise<SnookerTable>;
  batchUpdateTables(
    clubId: string,
    entries: Array<{ tableId: string; patch: TablePatch; knownTable?: SnookerTable }>
  ): Promise<SnookerTable[]>;
  syncClubTableCount(clubId: string, targetCount: number): Promise<void>;

  getSessionById(sessionId: string): Promise<TableSession | null>;
  getOpenSessionForTable(tableId: string): Promise<TableSession | null>;
  listClubSessions(clubId: string): Promise<TableSession[]>;
  createSession(session: TableSession): Promise<TableSession>;
  updateSession(sessionId: string, patch: SessionPatch, knownSession?: TableSession): Promise<TableSession>;

  savePushSubscription(sub: PushSubscriptionRecord): Promise<void>;
  listClubPushSubscriptions(clubId: string): Promise<PushSubscriptionRecord[]>;
  deletePushSubscription(clubId: string, subId: string): Promise<void>;

  listCreditCustomers(clubId: string): Promise<CreditCustomer[]>;
  getCreditCustomer(clubId: string, customerId: string): Promise<CreditCustomer | null>;
  createCreditCustomer(customer: CreditCustomer): Promise<CreditCustomer>;
  updateCreditCustomer(
    clubId: string,
    customerId: string,
    patch: CreditCustomerPatch,
    knownCustomer?: CreditCustomer
  ): Promise<CreditCustomer>;
  listCreditEntries(clubId: string, customerId: string): Promise<CreditLedgerEntry[]>;
  addCreditEntry(entry: CreditLedgerEntry): Promise<CreditLedgerEntry>;

  listClubExpenses(clubId: string): Promise<ClubExpense[]>;
  createClubExpense(expense: ClubExpense): Promise<ClubExpense>;
  deleteClubExpense(clubId: string, expenseId: string): Promise<void>;
}

function mapStoredAccountRow(row: Record<string, unknown>, nowMs = Date.now()): StoredAccount {
  return {
    ...mapHouseAccount(row, nowMs),
    passwordHash: String(row.password_hash || ""),
  };
}

const sqliteStore: DataStore = {
  async getAccountById(id, nowMs = Date.now()) {
    const db = getDb();
    const row = db.prepare("SELECT * FROM house_accounts WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return row ? mapStoredAccountRow(row, nowMs) : null;
  },

  async getAccountByEmail(email, nowMs = Date.now()) {
    const db = getDb();
    const clean = email.trim().toLowerCase();
    if (!clean) return null;
    const row = db.prepare("SELECT * FROM house_accounts WHERE lower(email) = ? LIMIT 1").get(clean) as
      | Record<string, unknown>
      | undefined;
    return row ? mapStoredAccountRow(row, nowMs) : null;
  },

  async listManagedAccounts(nowMs = Date.now()) {
    const db = getDb();
    const rows = db
      .prepare("SELECT * FROM house_accounts WHERE role != 'platform_owner' ORDER BY created_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => mapHouseAccount(r, nowMs));
  },

  async usernameExists(username) {
    const db = getDb();
    return Boolean(db.prepare("SELECT id FROM house_accounts WHERE lower(username) = lower(?)").get(username));
  },

  async createAccount(input) {
    return withTransaction((db) => {
      db.prepare(`
        INSERT INTO house_accounts (
          id, club_id, username, full_name, email, phone, club_name, password_hash, password_set, session_version, role, status, subscription_tier
        ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, 1, ?, 'pending_verification', 'none')
      `).run(
        input.id,
        input.clubId,
        input.username,
        input.fullName,
        input.email.trim().toLowerCase(),
        input.clubName,
        input.passwordHash,
        input.passwordSet === false ? 0 : 1,
        input.role
      );
      const row = db.prepare("SELECT * FROM house_accounts WHERE id = ?").get(input.id) as Record<string, unknown>;
      return mapStoredAccountRow(row);
    });
  },

  async updateAccount(id, patch, nowMs = Date.now()) {
    return withTransaction((db) => {
      const existing = db.prepare("SELECT * FROM house_accounts WHERE id = ?").get(id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new Error("Account not found");

      db.prepare(`
        UPDATE house_accounts
        SET password_hash = COALESCE(?, password_hash),
            password_set = COALESCE(?, password_set),
            session_version = CASE WHEN ? = 1 THEN session_version + 1 ELSE session_version END,
            status = COALESCE(?, status),
            subscription_tier = COALESCE(?, subscription_tier),
            approved_at = CASE WHEN ? = 1 THEN ? ELSE approved_at END,
            approved_by = CASE WHEN ? = 1 THEN ? ELSE approved_by END,
            subscription_expires_at = CASE WHEN ? = 1 THEN ? ELSE subscription_expires_at END,
            club_name = CASE WHEN ? = 1 THEN ? ELSE club_name END,
            full_name = COALESCE(?, full_name),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?
      `).run(
        patch.passwordHash ?? null,
        patch.passwordSet !== undefined ? (patch.passwordSet ? 1 : 0) : null,
        patch.incrementSessionVersion ? 1 : 0,
        patch.status ?? null,
        patch.subscriptionTier ?? null,
        patch.approvedAt !== undefined ? 1 : 0,
        patch.approvedAt ?? null,
        patch.approvedBy !== undefined ? 1 : 0,
        patch.approvedBy ?? null,
        patch.subscriptionExpiresAt !== undefined ? 1 : 0,
        patch.subscriptionExpiresAt ?? null,
        patch.clubName !== undefined ? 1 : 0,
        patch.clubName ?? null,
        patch.fullName ?? null,
        id
      );

      const updated = db.prepare("SELECT * FROM house_accounts WHERE id = ?").get(id) as Record<string, unknown>;
      return mapStoredAccountRow(updated, nowMs);
    });
  },

  async updateAccountsClubName(clubId, clubName) {
    const db = getDb();
    db.prepare("UPDATE house_accounts SET club_name = ?, full_name = ? WHERE club_id = ?").run(
      clubName,
      clubName,
      clubId
    );
  },

  async deleteAccount(id) {
    const db = getDb();
    const row = db.prepare("SELECT club_id, email FROM house_accounts WHERE id = ?").get(id) as
      | { club_id: string | null; email: string | null }
      | undefined;
    db.prepare("DELETE FROM house_accounts WHERE id = ?").run(id);
    return { clubId: row?.club_id ?? null, email: row?.email ?? null };
  },

  async countAccountsInClub(clubId) {
    const db = getDb();
    const res = db.prepare("SELECT COUNT(*) as c FROM house_accounts WHERE club_id = ?").get(clubId) as { c: number };
    return res.c;
  },

  async saveOtp(otp) {
    const cleanEmail = otp.email.trim().toLowerCase();
    withTransaction((db) => {
      db.prepare(`
        UPDATE email_otps
        SET consumed_at = ?
        WHERE lower(email) = ? AND purpose = ? AND consumed_at IS NULL
      `).run(otp.createdAt, cleanEmail, otp.purpose);

      db.prepare(`
        INSERT INTO email_otps (id, email, purpose, code_hash, attempts, max_attempts, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(otp.id, cleanEmail, otp.purpose, otp.codeHash, otp.attempts, otp.maxAttempts, otp.expiresAt, otp.createdAt);
    });
  },

  async getLatestActiveOtp(email, purpose) {
    const db = getDb();
    const cleanEmail = email.trim().toLowerCase();
    const row = db
      .prepare(`
        SELECT * FROM email_otps
        WHERE lower(email) = ? AND purpose = ? AND consumed_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
      `)
      .get(cleanEmail, purpose) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      purpose: row.purpose as OtpPurpose,
      codeHash: String(row.code_hash),
      attempts: Number(row.attempts ?? 0),
      maxAttempts: Number(row.max_attempts ?? 5),
      expiresAt: String(row.expires_at),
      consumedAt: row.consumed_at ? String(row.consumed_at) : null,
      createdAt: String(row.created_at),
    };
  },

  async updateOtp(_email, _purpose, id, patch) {
    const db = getDb();
    db.prepare(`
      UPDATE email_otps
      SET attempts = COALESCE(?, attempts),
          consumed_at = CASE WHEN ? = 1 THEN ? ELSE consumed_at END
      WHERE id = ?
    `).run(patch.attempts ?? null, patch.consumedAt !== undefined ? 1 : 0, patch.consumedAt ?? null, id);
  },

  async getClubById(clubId) {
    const db = getDb();
    const row = db.prepare("SELECT * FROM house_clubs WHERE id = ?").get(clubId) as Record<string, unknown> | undefined;
    return row ? mapHouseConfig(row) : null;
  },

  async getClubBySlug(clubSlug) {
    const db = getDb();
    const row = db
      .prepare("SELECT * FROM house_clubs WHERE lower(club_slug) = lower(?)")
      .get(clubSlug) as Record<string, unknown> | undefined;
    return row ? mapHouseConfig(row) : null;
  },

  async clubSlugExists(clubSlug, excludeClubId) {
    const db = getDb();
    if (excludeClubId) {
      return Boolean(
        db
          .prepare("SELECT id FROM house_clubs WHERE lower(club_slug) = lower(?) AND id != ?")
          .get(clubSlug, excludeClubId)
      );
    }
    return Boolean(db.prepare("SELECT id FROM house_clubs WHERE lower(club_slug) = lower(?)").get(clubSlug));
  },

  async findClubByName(clubName) {
    const db = getDb();
    const row = db
      .prepare("SELECT * FROM house_clubs WHERE lower(club_name) = lower(?) LIMIT 1")
      .get(clubName) as Record<string, unknown> | undefined;
    return row ? mapHouseConfig(row) : null;
  },

  async createClubWithTables({ id, clubSlug, clubName, tableCount }) {
    return withTransaction((db) => {
      db.prepare(`
        INSERT INTO house_clubs (
          id, club_slug, club_name, active_table_count, rate_per_minute_paisa, esewa_qr_image, khalti_qr_image, bank_qr_image, theme
        ) VALUES (?, ?, ?, ?, 500, NULL, NULL, NULL, 'dark')
      `).run(id, clubSlug, clubName, tableCount);

      const insertTable = db.prepare(`
        INSERT INTO house_tables (id, club_id, table_number, table_code, name, status, is_visible)
        VALUES (?, ?, ?, ?, ?, 'available', 1)
      `);
      for (let i = 1; i <= tableCount; i++) {
        insertTable.run(`${id}__table-${i}`, id, i, `table-${i}`, `Table ${i}`);
      }
      return mapHouseConfig(db.prepare("SELECT * FROM house_clubs WHERE id = ?").get(id) as Record<string, unknown>);
    });
  },

  async updateClub(clubId, patch) {
    return withTransaction((db) => {
      db.prepare(`
        UPDATE house_clubs
        SET club_name = COALESCE(?, club_name),
            club_slug = COALESCE(?, club_slug),
            active_table_count = COALESCE(?, active_table_count),
            rate_per_minute_paisa = COALESCE(?, rate_per_minute_paisa),
            rate_per_frame_paisa = COALESCE(?, rate_per_frame_paisa),
            esewa_qr_image = CASE WHEN ? = 1 THEN ? ELSE esewa_qr_image END,
            khalti_qr_image = CASE WHEN ? = 1 THEN ? ELSE khalti_qr_image END,
            bank_qr_image = CASE WHEN ? = 1 THEN ? ELSE bank_qr_image END,
            theme = COALESCE(?, theme),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?
      `).run(
        patch.clubName ?? null,
        patch.clubSlug ?? null,
        patch.activeTableCount ?? null,
        patch.ratePerMinutePaisa ?? null,
        patch.ratePerFramePaisa ?? null,
        patch.esewaQrImage !== undefined ? 1 : 0,
        patch.esewaQrImage ?? null,
        patch.khaltiQrImage !== undefined ? 1 : 0,
        patch.khaltiQrImage ?? null,
        patch.bankQrImage !== undefined ? 1 : 0,
        patch.bankQrImage ?? null,
        patch.theme ?? null,
        clubId
      );
      return mapHouseConfig(
        db.prepare("SELECT * FROM house_clubs WHERE id = ?").get(clubId) as Record<string, unknown>
      );
    });
  },

  async deleteClub(clubId) {
    const db = getDb();
    db.prepare("DELETE FROM house_clubs WHERE id = ?").run(clubId);
  },

  async listClubTables(clubId, includeHidden = false) {
    const db = getDb();
    const sql = includeHidden
      ? "SELECT * FROM house_tables WHERE club_id = ? ORDER BY table_number ASC"
      : "SELECT * FROM house_tables WHERE club_id = ? AND (is_visible = 1 OR status IN ('active', 'awaiting_payment')) ORDER BY table_number ASC";
    const rows = db.prepare(sql).all(clubId) as Array<Record<string, unknown>>;
    return rows.map(mapSnookerTable);
  },

  async getTable(clubId, tableIdOrCode) {
    const db = getDb();
    let row: Record<string, unknown> | undefined;
    if (clubId) {
      row = db
        .prepare("SELECT * FROM house_tables WHERE club_id = ? AND (id = ? OR table_code = ?) LIMIT 1")
        .get(clubId, tableIdOrCode, tableIdOrCode) as Record<string, unknown> | undefined;
    } else {
      row = db.prepare("SELECT * FROM house_tables WHERE id = ? LIMIT 1").get(tableIdOrCode) as
        | Record<string, unknown>
        | undefined;
    }
    return row ? mapSnookerTable(row) : null;
  },

  async updateTable(clubId, tableId, patch) {
    return withTransaction((db) => {
      db.prepare(`
        UPDATE house_tables
        SET name = COALESCE(?, name),
            mode = COALESCE(?, mode),
            status = COALESCE(?, status),
            is_visible = COALESCE(?, is_visible),
            custom_rate_per_minute_paisa = CASE WHEN ? = 1 THEN ? ELSE custom_rate_per_minute_paisa END,
            custom_rate_per_frame_paisa = CASE WHEN ? = 1 THEN ? ELSE custom_rate_per_frame_paisa END,
            custom_qr_image = CASE WHEN ? = 1 THEN ? ELSE custom_qr_image END,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ? AND club_id = ?
      `).run(
        patch.name ?? null,
        patch.mode ?? null,
        patch.status ?? null,
        patch.isVisible !== undefined ? (patch.isVisible ? 1 : 0) : null,
        patch.customRatePerMinutePaisa !== undefined ? 1 : 0,
        patch.customRatePerMinutePaisa ?? null,
        patch.customRatePerFramePaisa !== undefined ? 1 : 0,
        patch.customRatePerFramePaisa ?? null,
        patch.customQrImage !== undefined ? 1 : 0,
        patch.customQrImage ?? null,
        tableId,
        clubId
      );
      return mapSnookerTable(
        db.prepare("SELECT * FROM house_tables WHERE id = ?").get(tableId) as Record<string, unknown>
      );
    });
  },

  async batchUpdateTables(clubId, entries) {
    if (entries.length === 0) return [];
    return withTransaction((db) => {
      const stmt = db.prepare(`
        UPDATE house_tables
        SET name = COALESCE(?, name),
            mode = COALESCE(?, mode),
            status = COALESCE(?, status),
            is_visible = COALESCE(?, is_visible),
            custom_rate_per_minute_paisa = CASE WHEN ? = 1 THEN ? ELSE custom_rate_per_minute_paisa END,
            custom_rate_per_frame_paisa = CASE WHEN ? = 1 THEN ? ELSE custom_rate_per_frame_paisa END,
            custom_qr_image = CASE WHEN ? = 1 THEN ? ELSE custom_qr_image END,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ? AND club_id = ?
      `);
      const selectStmt = db.prepare("SELECT * FROM house_tables WHERE id = ?");
      const results: SnookerTable[] = [];
      for (const { tableId, patch } of entries) {
        stmt.run(
          patch.name ?? null,
          patch.mode ?? null,
          patch.status ?? null,
          patch.isVisible !== undefined ? (patch.isVisible ? 1 : 0) : null,
          patch.customRatePerMinutePaisa !== undefined ? 1 : 0,
          patch.customRatePerMinutePaisa ?? null,
          patch.customRatePerFramePaisa !== undefined ? 1 : 0,
          patch.customRatePerFramePaisa ?? null,
          patch.customQrImage !== undefined ? 1 : 0,
          patch.customQrImage ?? null,
          tableId,
          clubId
        );
        const row = selectStmt.get(tableId) as Record<string, unknown> | undefined;
        if (row) results.push(mapSnookerTable(row));
      }
      return results;
    });
  },

  async syncClubTableCount(clubId, targetCount) {
    const target = Math.min(50, Math.max(1, Math.floor(targetCount)));
    withTransaction((db) => {
      for (let i = 1; i <= target; i++) {
        const tableCode = `table-${i}`;
        const tableId = `${clubId}__${tableCode}`;
        const exists = db
          .prepare("SELECT id FROM house_tables WHERE club_id = ? AND table_number = ?")
          .get(clubId, i);
        if (!exists) {
          db.prepare(`
            INSERT INTO house_tables (id, club_id, table_number, table_code, name, status, is_visible)
            VALUES (?, ?, ?, ?, ?, 'available', 1)
          `).run(tableId, clubId, i, tableCode, `Table ${i}`);
        } else {
          db.prepare("UPDATE house_tables SET is_visible = 1 WHERE club_id = ? AND table_number = ?").run(clubId, i);
        }
      }
      db.prepare(`
        UPDATE house_tables
        SET is_visible = 0
        WHERE club_id = ? AND table_number > ? AND status = 'available'
      `).run(clubId, target);
    });
  },

  async getSessionById(sessionId) {
    const db = getDb();
    const row = db.prepare("SELECT * FROM house_sessions WHERE id = ?").get(sessionId) as
      | Record<string, unknown>
      | undefined;
    return row ? mapTableSession(row) : null;
  },

  async getOpenSessionForTable(tableId) {
    const db = getDb();
    const row = db
      .prepare("SELECT * FROM house_sessions WHERE table_id = ? AND status IN ('active', 'awaiting_payment') LIMIT 1")
      .get(tableId) as Record<string, unknown> | undefined;
    return row ? mapTableSession(row) : null;
  },

  async listClubSessions(clubId) {
    const db = getDb();
    const rows = db.prepare("SELECT * FROM house_sessions WHERE club_id = ?").all(clubId) as Array<
      Record<string, unknown>
    >;
    return rows.map(mapTableSession);
  },

  async createSession(session) {
    return withTransaction((db) => {
      db.prepare(`
        INSERT INTO house_sessions (
          id, club_id, table_id, session_token_hash, status, mode, billing_type, session_number, player_count,
          rate_per_minute_paisa, rate_per_frame_paisa, frames_played, menu_items_json, menu_subtotal_paisa,
          play_fee_paisa, started_at, started_at_ms, end_requested_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        session.id,
        session.clubId,
        session.tableId,
        session.sessionTokenHash,
        session.status,
        session.mode,
        session.billingType,
        session.sessionNumber,
        session.playerCount,
        session.ratePerMinutePaisa,
        session.ratePerFramePaisa,
        session.framesPlayed,
        JSON.stringify(session.menuItems || []),
        session.menuSubtotalPaisa ?? 0,
        session.playFeePaisa ?? null,
        session.startedAt,
        session.startedAtMs,
        session.endRequestedAt
      );
      return mapTableSession(
        db.prepare("SELECT * FROM house_sessions WHERE id = ?").get(session.id) as Record<string, unknown>
      );
    });
  },

  async updateSession(sessionId, patch) {
    return withTransaction((db) => {
      db.prepare(`
        UPDATE house_sessions
        SET status = COALESCE(?, status),
            player_count = COALESCE(?, player_count),
            frames_played = COALESCE(?, frames_played),
            menu_items_json = CASE WHEN ? = 1 THEN ? ELSE menu_items_json END,
            menu_subtotal_paisa = COALESCE(?, menu_subtotal_paisa),
            play_fee_paisa = CASE WHEN ? = 1 THEN ? ELSE play_fee_paisa END,
            end_requested_at = CASE WHEN ? = 1 THEN ? ELSE end_requested_at END,
            ended_at = CASE WHEN ? = 1 THEN ? ELSE ended_at END,
            duration_seconds = CASE WHEN ? = 1 THEN ? ELSE duration_seconds END,
            final_amount_paisa = CASE WHEN ? = 1 THEN ? ELSE final_amount_paisa END,
            payment_method = CASE WHEN ? = 1 THEN ? ELSE payment_method END,
            paid_now_paisa = CASE WHEN ? = 1 THEN ? ELSE paid_now_paisa END,
            paid_now_method = CASE WHEN ? = 1 THEN ? ELSE paid_now_method END,
            credit_amount_paisa = CASE WHEN ? = 1 THEN ? ELSE credit_amount_paisa END,
            settled_by_account_id = CASE WHEN ? = 1 THEN ? ELSE settled_by_account_id END,
            settled_by_name = CASE WHEN ? = 1 THEN ? ELSE settled_by_name END,
            paid_at = CASE WHEN ? = 1 THEN ? ELSE paid_at END,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?
      `).run(
        patch.status ?? null,
        patch.playerCount ?? null,
        patch.framesPlayed ?? null,
        patch.menuItems !== undefined ? 1 : 0,
        patch.menuItems !== undefined ? JSON.stringify(patch.menuItems) : null,
        patch.menuSubtotalPaisa ?? null,
        patch.playFeePaisa !== undefined ? 1 : 0,
        patch.playFeePaisa ?? null,
        patch.endRequestedAt !== undefined ? 1 : 0,
        patch.endRequestedAt ?? null,
        patch.endedAt !== undefined ? 1 : 0,
        patch.endedAt ?? null,
        patch.durationSeconds !== undefined ? 1 : 0,
        patch.durationSeconds ?? null,
        patch.finalAmountPaisa !== undefined ? 1 : 0,
        patch.finalAmountPaisa ?? null,
        patch.paymentMethod !== undefined ? 1 : 0,
        patch.paymentMethod ?? null,
        patch.paidNowPaisa !== undefined ? 1 : 0,
        patch.paidNowPaisa ?? null,
        patch.paidNowMethod !== undefined ? 1 : 0,
        patch.paidNowMethod ?? null,
        patch.creditAmountPaisa !== undefined ? 1 : 0,
        patch.creditAmountPaisa ?? null,
        patch.settledByAccountId !== undefined ? 1 : 0,
        patch.settledByAccountId ?? null,
        patch.settledByName !== undefined ? 1 : 0,
        patch.settledByName ?? null,
        patch.paidAt !== undefined ? 1 : 0,
        patch.paidAt ?? null,
        sessionId
      );
      return mapTableSession(
        db.prepare("SELECT * FROM house_sessions WHERE id = ?").get(sessionId) as Record<string, unknown>
      );
    });
  },

  async savePushSubscription(sub) {
    const db = getDb();
    db.prepare(`
      INSERT INTO push_subscriptions (id, club_id, account_id, endpoint, p256dh, auth, device_type, user_agent, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        club_id = excluded.club_id,
        account_id = excluded.account_id,
        endpoint = excluded.endpoint,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        device_type = excluded.device_type,
        user_agent = excluded.user_agent,
        updated_at = excluded.updated_at
    `).run(
      sub.id,
      sub.clubId,
      sub.accountId,
      sub.endpoint,
      sub.keys.p256dh,
      sub.keys.auth,
      sub.deviceType === "mobile" ? "mobile" : "desktop",
      sub.userAgent ?? null,
      sub.createdAt,
      sub.updatedAt
    );
  },

  async listClubPushSubscriptions(clubId) {
    const db = getDb();
    const rows = db
      .prepare("SELECT * FROM push_subscriptions WHERE club_id = ? ORDER BY updated_at DESC")
      .all(clubId) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const ua = r.user_agent ? String(r.user_agent) : null;
      const rawType = r.device_type ? String(r.device_type) : "";
      const deviceType: "mobile" | "desktop" =
        rawType === "mobile" || rawType === "desktop"
          ? rawType
          : ua && /android|iphone|ipad|ipod|mobile|blackberry|iemobile|opera mini|webos|windows phone|tablet/i.test(ua)
          ? "mobile"
          : "desktop";
      return {
        id: String(r.id),
        clubId: String(r.club_id),
        accountId: String(r.account_id),
        endpoint: String(r.endpoint),
        keys: {
          p256dh: String(r.p256dh),
          auth: String(r.auth),
        },
        deviceType,
        userAgent: ua,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      };
    });
  },

  async deletePushSubscription(clubId, subId) {
    const db = getDb();
    db.prepare("DELETE FROM push_subscriptions WHERE club_id = ? AND id = ?").run(clubId, subId);
  },

  async listCreditCustomers(clubId) {
    const db = getDb();
    const rows = db
      .prepare(
        "SELECT * FROM credit_customers WHERE club_id = ? ORDER BY name_lower ASC, name ASC"
      )
      .all(clubId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      clubId: String(r.club_id),
      name: String(r.name),
      phone: r.phone ? String(r.phone) : null,
      totalCreditPaisa: Number(r.total_credit_paisa ?? 0),
      totalPaidPaisa: Number(r.total_paid_paisa ?? 0),
      balancePaisa: Number(r.balance_paisa ?? 0),
      entryCount: Number(r.entry_count ?? 0),
      lastActivityAt: String(r.last_activity_at),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  },

  async getCreditCustomer(clubId, customerId) {
    const db = getDb();
    const r = db
      .prepare("SELECT * FROM credit_customers WHERE club_id = ? AND id = ? LIMIT 1")
      .get(clubId, customerId) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      clubId: String(r.club_id),
      name: String(r.name),
      phone: r.phone ? String(r.phone) : null,
      totalCreditPaisa: Number(r.total_credit_paisa ?? 0),
      totalPaidPaisa: Number(r.total_paid_paisa ?? 0),
      balancePaisa: Number(r.balance_paisa ?? 0),
      entryCount: Number(r.entry_count ?? 0),
      lastActivityAt: String(r.last_activity_at),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  },

  async createCreditCustomer(customer) {
    const db = getDb();
    db.prepare(`
      INSERT INTO credit_customers (
        id, club_id, name, name_lower, phone, total_credit_paisa, total_paid_paisa, balance_paisa, entry_count, last_activity_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      customer.id,
      customer.clubId,
      customer.name,
      customer.name.trim().toLowerCase(),
      customer.phone,
      customer.totalCreditPaisa,
      customer.totalPaidPaisa,
      customer.balancePaisa,
      customer.entryCount,
      customer.lastActivityAt,
      customer.createdAt,
      customer.updatedAt
    );
    return customer;
  },

  async updateCreditCustomer(clubId, customerId, patch) {
    return withTransaction((db) => {
      const nowIso = new Date().toISOString();
      db.prepare(`
        UPDATE credit_customers
        SET name = COALESCE(?, name),
            name_lower = COALESCE(?, name_lower),
            phone = CASE WHEN ? = 1 THEN ? ELSE phone END,
            total_credit_paisa = COALESCE(?, total_credit_paisa),
            total_paid_paisa = COALESCE(?, total_paid_paisa),
            balance_paisa = COALESCE(?, balance_paisa),
            entry_count = COALESCE(?, entry_count),
            last_activity_at = COALESCE(?, last_activity_at),
            updated_at = ?
        WHERE club_id = ? AND id = ?
      `).run(
        patch.name ?? null,
        patch.name ? patch.name.trim().toLowerCase() : null,
        patch.phone !== undefined ? 1 : 0,
        patch.phone ?? null,
        patch.totalCreditPaisa ?? null,
        patch.totalPaidPaisa ?? null,
        patch.balancePaisa ?? null,
        patch.entryCount ?? null,
        patch.lastActivityAt ?? null,
        nowIso,
        clubId,
        customerId
      );
      const r = db
        .prepare("SELECT * FROM credit_customers WHERE club_id = ? AND id = ? LIMIT 1")
        .get(clubId, customerId) as Record<string, unknown> | undefined;
      if (!r) throw new Error("Credit customer not found");
      return {
        id: String(r.id),
        clubId: String(r.club_id),
        name: String(r.name),
        phone: r.phone ? String(r.phone) : null,
        totalCreditPaisa: Number(r.total_credit_paisa ?? 0),
        totalPaidPaisa: Number(r.total_paid_paisa ?? 0),
        balancePaisa: Number(r.balance_paisa ?? 0),
        entryCount: Number(r.entry_count ?? 0),
        lastActivityAt: String(r.last_activity_at),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      };
    });
  },

  async listCreditEntries(clubId, customerId) {
    const db = getDb();
    const rows = db
      .prepare(
        "SELECT * FROM credit_entries WHERE club_id = ? AND customer_id = ? ORDER BY created_at DESC"
      )
      .all(clubId, customerId) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      let parsedMenu: MenuBillItem[] = [];
      try {
        const raw = JSON.parse(String(r.menu_items_json || "[]"));
        if (Array.isArray(raw)) parsedMenu = normalizeMenuItems(raw);
      } catch {
        parsedMenu = [];
      }
      const rawMode = r.mode ? String(r.mode) : null;
      const rawBilling = r.billing_type ? String(r.billing_type) : null;
      const rawPm = r.payment_method ? String(r.payment_method) : null;
      const entryType = r.type === "payment" ? "payment" : "credit_bill";
      const amountPaisa = Number(r.amount_paisa ?? 0);
      const balanceAfterPaisa = Number(r.balance_after_paisa ?? 0);
      const previousBalancePaisa =
        r.previous_balance_paisa !== null && r.previous_balance_paisa !== undefined
          ? Number(r.previous_balance_paisa)
          : entryType === "payment"
          ? balanceAfterPaisa + amountPaisa
          : Math.max(0, balanceAfterPaisa - amountPaisa);
      return {
        id: String(r.id),
        clubId: String(r.club_id),
        customerId: String(r.customer_id),
        customerName: String(r.customer_name),
        type: entryType,
        amountPaisa,
        previousBalancePaisa,
        balanceAfterPaisa,
        createdAt: String(r.created_at),
        recordedByName: r.recorded_by_name ? String(r.recorded_by_name) : null,
        authorizedBy: r.authorized_by ? String(r.authorized_by) : null,
        note: r.note ? String(r.note) : null,
        sessionId: r.session_id ? String(r.session_id) : null,
        sessionNumber:
          r.session_number !== null && r.session_number !== undefined ? Number(r.session_number) : null,
        tableId: r.table_id ? String(r.table_id) : null,
        tableName: r.table_name ? String(r.table_name) : null,
        mode: rawMode === "pool" || rawMode === "snooker" ? (rawMode as TableMode) : null,
        billingType:
          rawBilling === "frame" || rawBilling === "minute" ? (rawBilling as TableBillingType) : null,
        durationSeconds:
          r.duration_seconds !== null && r.duration_seconds !== undefined
            ? Number(r.duration_seconds)
            : null,
        ratePerMinutePaisa:
          r.rate_per_minute_paisa !== null && r.rate_per_minute_paisa !== undefined
            ? Number(r.rate_per_minute_paisa)
            : null,
        framesPlayed:
          r.frames_played !== null && r.frames_played !== undefined ? Number(r.frames_played) : null,
        ratePerFramePaisa:
          r.rate_per_frame_paisa !== null && r.rate_per_frame_paisa !== undefined
            ? Number(r.rate_per_frame_paisa)
            : null,
        menuItems: parsedMenu,
        menuSubtotalPaisa: Number(r.menu_subtotal_paisa ?? 0),
        playFeePaisa: Number(r.play_fee_paisa ?? 0),
        paymentMethod:
          rawPm === "cash" || rawPm === "esewa" || rawPm === "khalti" || rawPm === "bank_qr"
            ? (rawPm as CreditRepaymentMethod)
            : null,
        totalBillPaisa:
          r.total_bill_paisa !== null && r.total_bill_paisa !== undefined
            ? Number(r.total_bill_paisa)
            : null,
        paidNowPaisa:
          r.paid_now_paisa !== null && r.paid_now_paisa !== undefined
            ? Number(r.paid_now_paisa)
            : null,
        paidNowMethod: r.paid_now_method ? (String(r.paid_now_method) as PaidNowMethod) : null,
      };
    });
  },

  async addCreditEntry(entry) {
    const db = getDb();
    db.prepare(`
      INSERT INTO credit_entries (
        id, club_id, customer_id, customer_name, type, amount_paisa, previous_balance_paisa, balance_after_paisa,
        created_at, recorded_by_name, authorized_by, note,
        session_id, session_number, table_id, table_name, mode, billing_type,
        duration_seconds, rate_per_minute_paisa, frames_played, rate_per_frame_paisa,
        menu_items_json, menu_subtotal_paisa, play_fee_paisa, payment_method,
        total_bill_paisa, paid_now_paisa, paid_now_method
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.id,
      entry.clubId,
      entry.customerId,
      entry.customerName,
      entry.type,
      entry.amountPaisa,
      entry.previousBalancePaisa,
      entry.balanceAfterPaisa,
      entry.createdAt,
      entry.recordedByName,
      entry.authorizedBy,
      entry.note,
      entry.sessionId,
      entry.sessionNumber,
      entry.tableId,
      entry.tableName,
      entry.mode,
      entry.billingType,
      entry.durationSeconds,
      entry.ratePerMinutePaisa,
      entry.framesPlayed,
      entry.ratePerFramePaisa,
      JSON.stringify(entry.menuItems || []),
      entry.menuSubtotalPaisa,
      entry.playFeePaisa,
      entry.paymentMethod,
      entry.totalBillPaisa ?? null,
      entry.paidNowPaisa ?? null,
      entry.paidNowMethod ?? null
    );
    return entry;
  },

  async listClubExpenses(clubId) {
    const db = getDb();
    const rows = db
      .prepare("SELECT * FROM club_expenses WHERE club_id = ? ORDER BY expense_date DESC, created_at DESC")
      .all(clubId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      clubId: String(r.club_id),
      category: String(r.category),
      item: String(r.item || ""),
      amountPaisa: Number(r.amount_paisa ?? 0),
      expenseDate: String(r.expense_date),
      recordedByName: r.recorded_by_name ? String(r.recorded_by_name) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  },

  async createClubExpense(expense) {
    const db = getDb();
    db.prepare(`
      INSERT INTO club_expenses (
        id, club_id, category, item, amount_paisa, expense_date, recorded_by_name, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      expense.id,
      expense.clubId,
      expense.category,
      expense.item,
      expense.amountPaisa,
      expense.expenseDate,
      expense.recordedByName,
      expense.createdAt,
      expense.updatedAt
    );
    return expense;
  },

  async deleteClubExpense(clubId, expenseId) {
    const db = getDb();
    db.prepare("DELETE FROM club_expenses WHERE club_id = ? AND id = ?").run(clubId, expenseId);
  },
};

/**
 * Primary production/serverless persistence: Cloud Firestore (`cuepay-bfc40`).
 * Never uses local SQLite on Netlify/Vercel/production.
 * Only falls back to in-memory/tmp SQLite during unit tests or offline local dev without Firebase keys.
 */
export function isUsingFirestorePrimary(): boolean {
  if (isSqliteForcedForTests()) return false;
  if (isFirebaseConfigured()) return true;
  if (isServerlessRuntime() || process.env.NODE_ENV === "production") {
    // Always route to Firestore in serverless/production so we never attempt fs.mkdir on /var/task
    return true;
  }
  return false;
}

export function getStore(): DataStore {
  return isUsingFirestorePrimary() ? firestoreStore : sqliteStore;
}
