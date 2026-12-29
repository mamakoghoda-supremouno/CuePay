import crypto from "node:crypto";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
  writeBatch,
  type Firestore,
} from "firebase/firestore";
import { getFirestoreDb, syncApprovedClubToFirestore, syncSessionToFirestore } from "@/lib/firebase";
import {
  calculateMenuSubtotalPaisa,
  DEFAULT_POOL_RATE_PER_FRAME_PAISA,
  normalizeMenuItems,
  perMinuteToHourlyPaisa,
} from "@/lib/billing";
import { hashPassword } from "@/lib/crypto";
import { PLATFORM_OWNER_EMAIL, PLATFORM_OWNER_NAME } from "@/lib/db/sqlite";
import { paisaToRupees, rupeesToPaisa } from "@/lib/money";
import type {
  AccountRole,
  AccountStatus,
  ClubExpense,
  CreditCustomer,
  CreditLedgerEntry,
  CreditRepaymentMethod,
  HouseAccount,
  HouseConfig,
  OtpPurpose,
  PaidNowMethod,
  PushSubscriptionRecord,
  SnookerTable,
  SubscriptionTier,
  TableBillingType,
  TableMode,
  TableSession,
  ThemeMode,
} from "@/lib/types";
import type {
  AccountPatch,
  ClubPatch,
  CreateAccountInput,
  CreditCustomerPatch,
  DataStore,
  SessionPatch,
  StoredAccount,
  StoredOtp,
  TablePatch,
} from "@/lib/db/store";

function requireFirestore(): Firestore {
  const db = getFirestoreDb();
  if (!db) {
    throw new Error(
      "Cloud Firestore is not configured. Set NEXT_PUBLIC_FIREBASE_API_KEY, NEXT_PUBLIC_FIREBASE_PROJECT_ID, and NEXT_PUBLIC_FIREBASE_APP_ID."
    );
  }
  return db;
}

// Lightweight 15-second in-memory cache for static club config (immediately invalidated on write)
const CLUB_CACHE_TTL_MS = 15_000;
const clubCache = new Map<string, { value: HouseConfig; expiresAt: number }>();

function getCachedClub(clubId: string): HouseConfig | null {
  const hit = clubCache.get(clubId);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    clubCache.delete(clubId);
    return null;
  }
  return hit.value;
}

function setCachedClub(club: HouseConfig) {
  clubCache.set(club.id, { value: club, expiresAt: Date.now() + CLUB_CACHE_TTL_MS });
}

function invalidateCachedClub(clubId: string) {
  clubCache.delete(clubId);
}

function getConfiguredOwnerEmail(): string {
  return (
    process.env.ADMIN_OWNER_EMAIL ||
    process.env.CUEPAY_OWNER_EMAIL ||
    PLATFORM_OWNER_EMAIL
  )
    .trim()
    .toLowerCase();
}

function computeAccount(raw: Record<string, unknown>, nowMs = Date.now()): StoredAccount {
  const role = (raw.role as AccountRole) || "manager";
  const status = (raw.status as AccountStatus) || "pending";
  const expiresAt = raw.subscriptionExpiresAt ? String(raw.subscriptionExpiresAt) : null;
  const rawTier = String(raw.subscriptionTier || "none");
  const subscriptionTier: SubscriptionTier =
    rawTier === "trial" || rawTier === "paid" ? rawTier : "none";

  let isExpired = false;
  let daysRemaining = 0;
  let hoursRemaining = 0;

  if (role === "platform_owner") {
    isExpired = false;
    daysRemaining = 9999;
    hoursRemaining = 9999 * 24;
  } else if (expiresAt) {
    const diffMs = new Date(expiresAt).getTime() - nowMs;
    isExpired = diffMs <= 0;
    daysRemaining = Math.max(0, Math.ceil(diffMs / 86_400_000));
    hoursRemaining = Math.max(0, Math.ceil(diffMs / 3_600_000));
  } else if (status === "active") {
    isExpired = true;
    daysRemaining = 0;
    hoursRemaining = 0;
  }

  return {
    id: String(raw.id),
    clubId: raw.clubId ? String(raw.clubId) : null,
    username: String(raw.username || ""),
    fullName: String(raw.fullName || ""),
    email: raw.email ? String(raw.email).trim().toLowerCase() : null,
    phone: raw.phone ? String(raw.phone) : null,
    clubName: raw.clubName ? String(raw.clubName) : null,
    role,
    status,
    subscriptionTier,
    passwordSet: Boolean(raw.passwordSet),
    sessionVersion: Number(raw.sessionVersion ?? 1),
    approvedAt: raw.approvedAt ? String(raw.approvedAt) : null,
    approvedBy: raw.approvedBy ? String(raw.approvedBy) : null,
    subscriptionExpiresAt: expiresAt,
    isExpired,
    daysRemaining,
    hoursRemaining,
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
    passwordHash: String(raw.passwordHash || ""),
  };
}

function stripPasswordHash(acc: StoredAccount): HouseAccount {
  const { passwordHash: _pw, ...safe } = acc;
  void _pw;
  return safe;
}

function mapClubDoc(raw: Record<string, unknown>): HouseConfig {
  const rpm = Number(raw.ratePerMinutePaisa ?? 500);
  const rpf = Number(raw.ratePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA);
  const rawTheme = String(raw.theme || "dark");
  const theme: ThemeMode = rawTheme === "gray" || rawTheme === "light" ? rawTheme : "dark";
  return {
    id: String(raw.id),
    clubSlug: String(raw.clubSlug),
    clubName: String(raw.clubName),
    activeTableCount: Number(raw.activeTableCount ?? 5),
    ratePerMinutePaisa: rpm,
    hourlyRatePaisa: perMinuteToHourlyPaisa(rpm),
    ratePerFramePaisa: Number.isFinite(rpf) ? rpf : DEFAULT_POOL_RATE_PER_FRAME_PAISA,
    esewaQrImage: raw.esewaQrImage ? String(raw.esewaQrImage) : null,
    khaltiQrImage: raw.khaltiQrImage ? String(raw.khaltiQrImage) : null,
    bankQrImage: raw.bankQrImage ? String(raw.bankQrImage) : null,
    theme,
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
  };
}

function mapTableDoc(raw: Record<string, unknown>): SnookerTable {
  let customRatePerMinutePaisa: number | null = null;
  if (raw.customRatePerMinutePaisa !== null && raw.customRatePerMinutePaisa !== undefined) {
    customRatePerMinutePaisa = Number(raw.customRatePerMinutePaisa);
  } else if (typeof raw.ratePerMin === "number" && Number.isFinite(raw.ratePerMin)) {
    customRatePerMinutePaisa = rupeesToPaisa(raw.ratePerMin);
  }
  let customRatePerFramePaisa: number | null = null;
  if (raw.customRatePerFramePaisa !== null && raw.customRatePerFramePaisa !== undefined) {
    customRatePerFramePaisa = Number(raw.customRatePerFramePaisa);
  } else if (typeof raw.ratePerFrame === "number" && Number.isFinite(raw.ratePerFrame)) {
    customRatePerFramePaisa = rupeesToPaisa(raw.ratePerFrame);
  }
  const rawMode = String(raw.mode || "snooker");
  const mode: TableMode = rawMode === "pool" ? "pool" : "snooker";
  return {
    id: String(raw.id),
    clubId: String(raw.clubId),
    tableNumber: Number(raw.tableNumber),
    tableCode: String(raw.tableCode || `table-${raw.tableNumber}`),
    name: String(raw.name),
    mode,
    status: (raw.status as SnookerTable["status"]) || "available",
    isVisible: raw.isVisible === undefined ? true : Boolean(raw.isVisible),
    customRatePerMinutePaisa,
    customRatePerFramePaisa,
    customQrImage: raw.customQrImage ? String(raw.customQrImage) : null,
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
  };
}

function mapSessionDoc(raw: Record<string, unknown>): TableSession {
  const startedAt = String(raw.startedAt);
  const startedAtMs =
    typeof raw.startedAtMs === "number" && Number.isFinite(raw.startedAtMs)
      ? raw.startedAtMs
      : new Date(startedAt).getTime();
  const rawMode = String(raw.mode || "snooker");
  const mode: TableMode = rawMode === "pool" ? "pool" : "snooker";
  const rawBilling = raw.billingType ? String(raw.billingType) : "";
  const billingType: TableBillingType =
    rawBilling === "frame" || rawBilling === "minute"
      ? rawBilling
      : mode === "pool"
      ? "frame"
      : "minute";
  const menuItems = Array.isArray(raw.menuItems)
    ? normalizeMenuItems(raw.menuItems as Array<{ id?: string; name: string; qty: number; ratePaisa: number }>)
    : [];
  const menuSubtotalPaisa =
    typeof raw.menuSubtotalPaisa === "number" && Number.isFinite(raw.menuSubtotalPaisa)
      ? raw.menuSubtotalPaisa
      : calculateMenuSubtotalPaisa(menuItems);
  return {
    id: String(raw.id),
    clubId: String(raw.clubId),
    tableId: String(raw.tableId),
    sessionTokenHash: String(raw.sessionTokenHash || ""),
    status: (raw.status as TableSession["status"]) || "active",
    mode,
    billingType,
    sessionNumber: Math.max(1, Number(raw.sessionNumber || 1)),
    playerCount: Number(raw.playerCount || 2),
    ratePerMinutePaisa:
      raw.ratePerMinutePaisa !== null && raw.ratePerMinutePaisa !== undefined
        ? Number(raw.ratePerMinutePaisa)
        : 500,
    ratePerFramePaisa: Number(raw.ratePerFramePaisa ?? DEFAULT_POOL_RATE_PER_FRAME_PAISA),
    framesPlayed: Math.max(1, Number(raw.framesPlayed || 1)),
    menuItems,
    menuSubtotalPaisa,
    playFeePaisa:
      raw.playFeePaisa !== null && raw.playFeePaisa !== undefined ? Number(raw.playFeePaisa) : null,
    startedAt,
    startedAtMs,
    endRequestedAt: raw.endRequestedAt ? String(raw.endRequestedAt) : null,
    endedAt: raw.endedAt ? String(raw.endedAt) : null,
    durationSeconds:
      raw.durationSeconds !== null && raw.durationSeconds !== undefined ? Number(raw.durationSeconds) : null,
    finalAmountPaisa:
      raw.finalAmountPaisa !== null && raw.finalAmountPaisa !== undefined ? Number(raw.finalAmountPaisa) : null,
    paymentMethod: raw.paymentMethod ? (raw.paymentMethod as TableSession["paymentMethod"]) : null,
    paidNowPaisa:
      raw.paidNowPaisa !== null && raw.paidNowPaisa !== undefined ? Number(raw.paidNowPaisa) : null,
    paidNowMethod: raw.paidNowMethod ? (String(raw.paidNowMethod) as PaidNowMethod) : null,
    creditAmountPaisa:
      raw.creditAmountPaisa !== null && raw.creditAmountPaisa !== undefined
        ? Number(raw.creditAmountPaisa)
        : null,
    settledByAccountId: raw.settledByAccountId ? String(raw.settledByAccountId) : null,
    settledByName: raw.settledByName ? String(raw.settledByName) : null,
    paidAt: raw.paidAt ? String(raw.paidAt) : null,
    createdAt: String(raw.createdAt || raw.startedAt),
    updatedAt: String(raw.updatedAt || raw.startedAt),
  };
}

function otpDocId(email: string, purpose: OtpPurpose): string {
  return `${email.trim().toLowerCase()}__${purpose}`;
}

async function ensureOwnerAccountInFirestore(nowMs = Date.now()): Promise<StoredAccount> {
  const db = requireFirestore();
  const ownerEmail = getConfiguredOwnerEmail();
  const ref = doc(db, "house_accounts", "owner-hridaya");
  const snap = await getDoc(ref);
  if (snap.exists()) {
    const data = snap.data() as Record<string, unknown>;
    if (String(data.email || "").toLowerCase() !== ownerEmail) {
      await setDoc(ref, { email: ownerEmail, updatedAt: new Date(nowMs).toISOString() }, { merge: true });
      data.email = ownerEmail;
    }
    return computeAccount({ id: "owner-hridaya", ...data }, nowMs);
  }

  const nowIso = new Date(nowMs).toISOString();
  const record = {
    id: "owner-hridaya",
    clubId: null,
    username: "hridaya_owner",
    fullName: PLATFORM_OWNER_NAME,
    email: ownerEmail,
    phone: null,
    clubName: "CuePay Platform",
    passwordHash: hashPassword(crypto.randomBytes(32).toString("hex")),
    passwordSet: false,
    sessionVersion: 1,
    role: "platform_owner",
    status: "active",
    subscriptionTier: "paid",
    approvedAt: nowIso,
    approvedBy: "system",
    subscriptionExpiresAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await setDoc(ref, record);
  return computeAccount(record, nowMs);
}

export const firestoreStore: DataStore = {
  async getAccountById(id, nowMs = Date.now()) {
    if (id === "owner-hridaya") {
      return ensureOwnerAccountInFirestore(nowMs);
    }
    const db = requireFirestore();
    const snap = await getDoc(doc(db, "house_accounts", id));
    if (!snap.exists()) return null;
    return computeAccount({ id: snap.id, ...(snap.data() as Record<string, unknown>) }, nowMs);
  },

  async getAccountByEmail(email, nowMs = Date.now()) {
    const clean = email.trim().toLowerCase();
    if (!clean) return null;
    if (clean === getConfiguredOwnerEmail()) {
      return ensureOwnerAccountInFirestore(nowMs);
    }
    const db = requireFirestore();
    const q = query(collection(db, "house_accounts"), where("email", "==", clean));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const d = snap.docs[0];
    return computeAccount({ id: d.id, ...(d.data() as Record<string, unknown>) }, nowMs);
  },

  async listManagedAccounts(nowMs = Date.now()) {
    const db = requireFirestore();
    const snap = await getDocs(collection(db, "house_accounts"));
    const items: HouseAccount[] = [];
    for (const d of snap.docs) {
      const acc = computeAccount({ id: d.id, ...(d.data() as Record<string, unknown>) }, nowMs);
      if (acc.role !== "platform_owner") {
        items.push(stripPasswordHash(acc));
      }
    }
    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return items;
  },

  async usernameExists(username) {
    const db = requireFirestore();
    const q = query(collection(db, "house_accounts"), where("usernameLower", "==", username.toLowerCase()));
    const snap = await getDocs(q);
    return !snap.empty;
  },

  async createAccount(input: CreateAccountInput) {
    const db = requireFirestore();
    const nowIso = new Date().toISOString();
    const cleanEmail = input.email.trim().toLowerCase();
    const docData = {
      id: input.id,
      clubId: input.clubId,
      username: input.username,
      usernameLower: input.username.toLowerCase(),
      fullName: input.fullName,
      email: cleanEmail,
      phone: null,
      clubName: input.clubName,
      passwordHash: input.passwordHash,
      passwordSet: input.passwordSet ?? true,
      sessionVersion: 1,
      role: input.role,
      status: "pending_verification" as AccountStatus,
      subscriptionTier: "none" as SubscriptionTier,
      approvedAt: null,
      approvedBy: null,
      subscriptionExpiresAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await setDoc(doc(db, "house_accounts", input.id), docData);
    const acc = computeAccount(docData);
    await syncApprovedClubToFirestore(stripPasswordHash(acc));
    return acc;
  },

  async updateAccount(id: string, patch: AccountPatch, nowMs = Date.now()) {
    const db = requireFirestore();
    const ref = doc(db, "house_accounts", id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      throw new Error("Account not found");
    }
    const existing = snap.data() as Record<string, unknown>;
    const nextVersion = patch.incrementSessionVersion
      ? Number(existing.sessionVersion ?? 1) + 1
      : Number(existing.sessionVersion ?? 1);

    const updates: Record<string, unknown> = {
      updatedAt: new Date(nowMs).toISOString(),
      sessionVersion: nextVersion,
    };
    if (patch.passwordHash !== undefined) updates.passwordHash = patch.passwordHash;
    if (patch.passwordSet !== undefined) updates.passwordSet = patch.passwordSet;
    if (patch.status !== undefined) updates.status = patch.status;
    if (patch.subscriptionTier !== undefined) updates.subscriptionTier = patch.subscriptionTier;
    if (patch.approvedAt !== undefined) updates.approvedAt = patch.approvedAt;
    if (patch.approvedBy !== undefined) updates.approvedBy = patch.approvedBy;
    if (patch.subscriptionExpiresAt !== undefined) updates.subscriptionExpiresAt = patch.subscriptionExpiresAt;
    if (patch.clubName !== undefined) updates.clubName = patch.clubName;
    if (patch.fullName !== undefined) updates.fullName = patch.fullName;

    await setDoc(ref, updates, { merge: true });
    const merged = { id, ...existing, ...updates };
    const acc = computeAccount(merged, nowMs);
    if (acc.role !== "platform_owner") {
      await syncApprovedClubToFirestore(stripPasswordHash(acc));
    }
    return acc;
  },

  async updateAccountsClubName(clubId: string, clubName: string) {
    const db = requireFirestore();
    const q = query(collection(db, "house_accounts"), where("clubId", "==", clubId));
    const snap = await getDocs(q);
    const nowIso = new Date().toISOString();
    await Promise.all(
      snap.docs.map(async (d) => {
        await setDoc(
          doc(db, "house_accounts", d.id),
          { clubName, fullName: clubName, updatedAt: nowIso },
          { merge: true }
        );
        const merged = computeAccount({ id: d.id, ...(d.data() as Record<string, unknown>), clubName, fullName: clubName });
        await syncApprovedClubToFirestore(stripPasswordHash(merged));
      })
    );
  },

  async deleteAccount(id: string) {
    const db = requireFirestore();
    const ref = doc(db, "house_accounts", id);
    const snap = await getDoc(ref);
    if (!snap.exists()) return { clubId: null, email: null };
    const data = snap.data() as Record<string, unknown>;
    const clubId = data.clubId ? String(data.clubId) : null;
    const email = data.email ? String(data.email).trim().toLowerCase() : null;
    await deleteDoc(ref);
    if (email) {
      await deleteDoc(doc(db, "approved_clubs", email)).catch(() => {});
    }
    return { clubId, email };
  },

  async countAccountsInClub(clubId: string) {
    const db = requireFirestore();
    const q = query(collection(db, "house_accounts"), where("clubId", "==", clubId));
    const snap = await getDocs(q);
    return snap.size;
  },

  async saveOtp(otp: StoredOtp) {
    const db = requireFirestore();
    const cleanEmail = otp.email.trim().toLowerCase();
    const docKey = otpDocId(cleanEmail, otp.purpose);
    await setDoc(doc(db, "email_otps", docKey), {
      ...otp,
      email: cleanEmail,
      updatedAt: new Date().toISOString(),
    });
  },

  async getLatestActiveOtp(email: string, purpose: OtpPurpose) {
    const db = requireFirestore();
    const cleanEmail = email.trim().toLowerCase();
    const snap = await getDoc(doc(db, "email_otps", otpDocId(cleanEmail, purpose)));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    if (data.consumedAt) return null;
    return {
      id: String(data.id),
      email: String(data.email),
      purpose: data.purpose as OtpPurpose,
      codeHash: String(data.codeHash),
      attempts: Number(data.attempts ?? 0),
      maxAttempts: Number(data.maxAttempts ?? 5),
      expiresAt: String(data.expiresAt),
      consumedAt: data.consumedAt ? String(data.consumedAt) : null,
      createdAt: String(data.createdAt),
    };
  },

  async updateOtp(email, purpose, _id, patch) {
    const db = requireFirestore();
    const cleanEmail = email.trim().toLowerCase();
    const updates: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    if (patch.attempts !== undefined) updates.attempts = patch.attempts;
    if (patch.consumedAt !== undefined) updates.consumedAt = patch.consumedAt;
    await setDoc(doc(db, "email_otps", otpDocId(cleanEmail, purpose)), updates, { merge: true });
  },

  async getClubById(clubId: string) {
    const cached = getCachedClub(clubId);
    if (cached) return cached;
    const db = requireFirestore();
    const snap = await getDoc(doc(db, "house_clubs", clubId));
    if (!snap.exists()) return null;
    const mapped = mapClubDoc({ id: snap.id, ...(snap.data() as Record<string, unknown>) });
    setCachedClub(mapped);
    return mapped;
  },

  async getClubBySlug(clubSlug: string) {
    const db = requireFirestore();
    const clean = clubSlug.trim().toLowerCase();
    const q = query(collection(db, "house_clubs"), where("clubSlugLower", "==", clean));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const d = snap.docs[0];
    return mapClubDoc({ id: d.id, ...(d.data() as Record<string, unknown>) });
  },

  async clubSlugExists(clubSlug: string, excludeClubId?: string) {
    const db = requireFirestore();
    const q = query(collection(db, "house_clubs"), where("clubSlugLower", "==", clubSlug.trim().toLowerCase()));
    const snap = await getDocs(q);
    return snap.docs.some((d) => d.id !== excludeClubId);
  },

  async findClubByName(clubName: string) {
    const db = requireFirestore();
    const q = query(collection(db, "house_clubs"), where("clubNameLower", "==", clubName.trim().toLowerCase()));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const d = snap.docs[0];
    return mapClubDoc({ id: d.id, ...(d.data() as Record<string, unknown>) });
  },

  async createClubWithTables({ id, clubSlug, clubName, tableCount }) {
    const db = requireFirestore();
    const nowIso = new Date().toISOString();
    const clubDoc = {
      id,
      clubSlug,
      clubSlugLower: clubSlug.toLowerCase(),
      clubName,
      clubNameLower: clubName.toLowerCase(),
      activeTableCount: tableCount,
      ratePerMinutePaisa: 500,
      ratePerFramePaisa: DEFAULT_POOL_RATE_PER_FRAME_PAISA,
      esewaQrImage: null,
      khaltiQrImage: null,
      bankQrImage: null,
      theme: "dark" as ThemeMode,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await setDoc(doc(db, "house_clubs", id), clubDoc);

    const tableWrites: Promise<unknown>[] = [];
    for (let i = 1; i <= tableCount; i++) {
      const tableCode = `table-${i}`;
      const tableId = `${id}__${tableCode}`;
      const tbl: SnookerTable = {
        id: tableId,
        clubId: id,
        tableNumber: i,
        tableCode,
        name: `Table ${i}`,
        mode: "snooker",
        status: "available",
        isVisible: true,
        customRatePerMinutePaisa: null,
        customRatePerFramePaisa: null,
        customQrImage: null,
        updatedAt: nowIso,
      };
      tableWrites.push(
        setDoc(doc(db, "clubs", id, "tables", tableId), {
          ...tbl,
          ratePerMin: null,
          ratePerHr: null,
          ratePerFrame: null,
          endRequestedAt: null,
          activeSessionId: null,
        })
      );
    }
    await Promise.all(tableWrites);
    return mapClubDoc(clubDoc);
  },

  async updateClub(clubId: string, patch: ClubPatch) {
    const db = requireFirestore();
    const ref = doc(db, "house_clubs", clubId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      throw new Error("Club workspace not found");
    }
    const existing = snap.data() as Record<string, unknown>;
    const updates: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    if (patch.clubName !== undefined) {
      updates.clubName = patch.clubName;
      updates.clubNameLower = patch.clubName.toLowerCase();
    }
    if (patch.clubSlug !== undefined) {
      updates.clubSlug = patch.clubSlug;
      updates.clubSlugLower = patch.clubSlug.toLowerCase();
    }
    if (patch.activeTableCount !== undefined) updates.activeTableCount = patch.activeTableCount;
    if (patch.ratePerMinutePaisa !== undefined) updates.ratePerMinutePaisa = patch.ratePerMinutePaisa;
    if (patch.ratePerFramePaisa !== undefined) updates.ratePerFramePaisa = patch.ratePerFramePaisa;
    if (patch.esewaQrImage !== undefined) updates.esewaQrImage = patch.esewaQrImage;
    if (patch.khaltiQrImage !== undefined) updates.khaltiQrImage = patch.khaltiQrImage;
    if (patch.bankQrImage !== undefined) updates.bankQrImage = patch.bankQrImage;
    if (patch.theme !== undefined) updates.theme = patch.theme;

    await setDoc(ref, updates, { merge: true });
    const mapped = mapClubDoc({ id: clubId, ...existing, ...updates });
    setCachedClub(mapped);
    return mapped;
  },

  async deleteClub(clubId: string) {
    invalidateCachedClub(clubId);
    const db = requireFirestore();
    // Delete tables, sessions, push_subscriptions, expenses & credits (with nested entries) subcollections
    for (const sub of ["tables", "sessions", "push_subscriptions", "expenses"]) {
      const snap = await getDocs(collection(db, "clubs", clubId, sub));
      await Promise.all(snap.docs.map((d) => deleteDoc(doc(db, "clubs", clubId, sub, d.id))));
    }
    const creditsSnap = await getDocs(collection(db, "clubs", clubId, "credits"));
    await Promise.all(
      creditsSnap.docs.map(async (cd) => {
        const entriesSnap = await getDocs(collection(db, "clubs", clubId, "credits", cd.id, "entries"));
        await Promise.all(
          entriesSnap.docs.map((ed) => deleteDoc(doc(db, "clubs", clubId, "credits", cd.id, "entries", ed.id)))
        );
        await deleteDoc(doc(db, "clubs", clubId, "credits", cd.id));
      })
    );
    const sessSnap = await getDocs(query(collection(db, "house_sessions"), where("clubId", "==", clubId)));
    await Promise.all(sessSnap.docs.map((d) => deleteDoc(doc(db, "house_sessions", d.id))));
    await deleteDoc(doc(db, "clubs", clubId)).catch(() => {});
    await deleteDoc(doc(db, "house_clubs", clubId)).catch(() => {});
  },

  async listClubTables(clubId: string, includeHidden = false) {
    const db = requireFirestore();
    const snap = await getDocs(collection(db, "clubs", clubId, "tables"));
    const items = snap.docs.map((d) => mapTableDoc({ id: d.id, ...(d.data() as Record<string, unknown>) }));
    const filtered = includeHidden
      ? items
      : items.filter((t) => t.isVisible || t.status === "active" || t.status === "awaiting_payment");
    filtered.sort((a, b) => a.tableNumber - b.tableNumber);
    return filtered;
  },

  async getTable(clubId: string | null, tableIdOrCode: string) {
    const db = requireFirestore();
    let resolvedClubId = clubId;
    if (!resolvedClubId && tableIdOrCode.includes("__")) {
      resolvedClubId = tableIdOrCode.split("__")[0];
    }
    if (!resolvedClubId) return null;

    // Direct doc hit by full table ID
    const direct = await getDoc(doc(db, "clubs", resolvedClubId, "tables", tableIdOrCode));
    if (direct.exists()) {
      return mapTableDoc({ id: direct.id, ...(direct.data() as Record<string, unknown>) });
    }
    // Lookup by table_code (e.g. "table-1")
    const composed = `${resolvedClubId}__${tableIdOrCode}`;
    const byComposed = await getDoc(doc(db, "clubs", resolvedClubId, "tables", composed));
    if (byComposed.exists()) {
      return mapTableDoc({ id: byComposed.id, ...(byComposed.data() as Record<string, unknown>) });
    }
    const all = await firestoreStore.listClubTables(resolvedClubId, true);
    return all.find((t) => t.id === tableIdOrCode || t.tableCode === tableIdOrCode) || null;
  },

  async updateTable(clubId: string, tableId: string, patch: TablePatch, syncExtra, knownTable) {
    const db = requireFirestore();
    const ref = doc(db, "clubs", clubId, "tables", tableId);
    let existing: Record<string, unknown>;
    if (knownTable) {
      existing = { ...knownTable };
    } else {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new Error("Table not found in your club");
      }
      existing = snap.data() as Record<string, unknown>;
    }
    const updates: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    if (patch.name !== undefined) updates.name = patch.name;
    if (patch.mode !== undefined) updates.mode = patch.mode;
    if (patch.status !== undefined) updates.status = patch.status;
    if (patch.isVisible !== undefined) updates.isVisible = patch.isVisible;
    if (patch.customRatePerMinutePaisa !== undefined) {
      updates.customRatePerMinutePaisa = patch.customRatePerMinutePaisa;
      updates.ratePerMin =
        patch.customRatePerMinutePaisa !== null
          ? paisaToRupees(patch.customRatePerMinutePaisa)
          : null;
      updates.ratePerHr =
        patch.customRatePerMinutePaisa !== null
          ? paisaToRupees(perMinuteToHourlyPaisa(patch.customRatePerMinutePaisa))
          : null;
    }
    if (patch.customRatePerFramePaisa !== undefined) {
      updates.customRatePerFramePaisa = patch.customRatePerFramePaisa;
      updates.ratePerFrame =
        patch.customRatePerFramePaisa !== null
          ? paisaToRupees(patch.customRatePerFramePaisa)
          : null;
    }
    if (patch.customQrImage !== undefined) updates.customQrImage = patch.customQrImage;
    if (syncExtra?.endRequestedAt !== undefined) updates.endRequestedAt = syncExtra.endRequestedAt;
    if (syncExtra?.activeSessionId !== undefined) updates.activeSessionId = syncExtra.activeSessionId;

    await setDoc(ref, updates, { merge: true });
    const mapped = mapTableDoc({ id: tableId, ...existing, ...updates });
    return mapped;
  },

  async batchUpdateTables(clubId, entries) {
    if (entries.length === 0) return [];
    const db = requireFirestore();
    const batch = writeBatch(db);
    const nowIso = new Date().toISOString();
    const results: SnookerTable[] = [];

    for (const { tableId, patch, knownTable } of entries) {
      const ref = doc(db, "clubs", clubId, "tables", tableId);
      let existing: Record<string, unknown>;
      if (knownTable) {
        existing = { ...knownTable };
      } else {
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          throw new Error(`Table not found in your club: ${tableId}`);
        }
        existing = snap.data() as Record<string, unknown>;
      }

      const updates: Record<string, unknown> = { updatedAt: nowIso };
      if (patch.name !== undefined) updates.name = patch.name;
      if (patch.mode !== undefined) updates.mode = patch.mode;
      if (patch.status !== undefined) updates.status = patch.status;
      if (patch.isVisible !== undefined) updates.isVisible = patch.isVisible;
      if (patch.customRatePerMinutePaisa !== undefined) {
        updates.customRatePerMinutePaisa = patch.customRatePerMinutePaisa;
        updates.ratePerMin =
          patch.customRatePerMinutePaisa !== null
            ? paisaToRupees(patch.customRatePerMinutePaisa)
            : null;
        updates.ratePerHr =
          patch.customRatePerMinutePaisa !== null
            ? paisaToRupees(perMinuteToHourlyPaisa(patch.customRatePerMinutePaisa))
            : null;
      }
      if (patch.customRatePerFramePaisa !== undefined) {
        updates.customRatePerFramePaisa = patch.customRatePerFramePaisa;
        updates.ratePerFrame =
          patch.customRatePerFramePaisa !== null
            ? paisaToRupees(patch.customRatePerFramePaisa)
            : null;
      }
      if (patch.customQrImage !== undefined) updates.customQrImage = patch.customQrImage;

      batch.set(ref, updates, { merge: true });
      results.push(mapTableDoc({ id: tableId, ...existing, ...updates }));
    }

    await batch.commit();
    return results;
  },

  async syncClubTableCount(clubId: string, targetCount: number) {
    const db = requireFirestore();
    const target = Math.min(50, Math.max(1, Math.floor(targetCount)));
    const existing = await firestoreStore.listClubTables(clubId, true);
    const byNum = new Map<number, SnookerTable>();
    for (const t of existing) byNum.set(t.tableNumber, t);
    const nowIso = new Date().toISOString();

    const batch = writeBatch(db);
    let writeCount = 0;

    for (let i = 1; i <= target; i++) {
      const found = byNum.get(i);
      if (!found) {
        const tableCode = `table-${i}`;
        const tableId = `${clubId}__${tableCode}`;
        const tbl: SnookerTable = {
          id: tableId,
          clubId,
          tableNumber: i,
          tableCode,
          name: `Table ${i}`,
          mode: "snooker",
          status: "available",
          isVisible: true,
          customRatePerMinutePaisa: null,
          customRatePerFramePaisa: null,
          customQrImage: null,
          updatedAt: nowIso,
        };
        batch.set(doc(db, "clubs", clubId, "tables", tableId), {
          ...tbl,
          ratePerMin: null,
          ratePerHr: null,
          ratePerFrame: null,
          endRequestedAt: null,
          activeSessionId: null,
        });
        writeCount += 1;
      } else if (!found.isVisible) {
        batch.set(
          doc(db, "clubs", clubId, "tables", found.id),
          { isVisible: true, updatedAt: nowIso },
          { merge: true }
        );
        writeCount += 1;
      }
    }

    for (const t of existing) {
      if (t.tableNumber > target && t.status === "available" && t.isVisible) {
        batch.set(
          doc(db, "clubs", clubId, "tables", t.id),
          { isVisible: false, updatedAt: nowIso },
          { merge: true }
        );
        writeCount += 1;
      }
    }

    if (writeCount > 0) {
      await batch.commit();
    }
  },

  async getSessionById(sessionId: string) {
    const db = requireFirestore();
    const snap = await getDoc(doc(db, "house_sessions", sessionId));
    if (!snap.exists()) return null;
    return mapSessionDoc({ id: snap.id, ...(snap.data() as Record<string, unknown>) });
  },

  async getOpenSessionForTable(tableId: string) {
    const db = requireFirestore();
    const q = query(collection(db, "house_sessions"), where("tableId", "==", tableId));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const s = mapSessionDoc({ id: d.id, ...(d.data() as Record<string, unknown>) });
      if (s.status === "active" || s.status === "awaiting_payment") {
        return s;
      }
    }
    return null;
  },

  async listClubSessions(clubId: string) {
    const db = requireFirestore();
    const q = query(collection(db, "house_sessions"), where("clubId", "==", clubId));
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapSessionDoc({ id: d.id, ...(d.data() as Record<string, unknown>) }));
  },

  async createSession(session: TableSession) {
    const db = requireFirestore();
    const { sessionTokenHash: _h, ...safe } = session;
    void _h;
    await Promise.all([
      setDoc(doc(db, "house_sessions", session.id), session),
      syncSessionToFirestore(session.clubId, safe),
    ]);
    return session;
  },

  async updateSession(sessionId: string, patch: SessionPatch, knownSession) {
    const db = requireFirestore();
    const ref = doc(db, "house_sessions", sessionId);
    let existing: Record<string, unknown>;
    if (knownSession) {
      existing = { ...knownSession };
    } else {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new Error("Session not found");
      }
      existing = snap.data() as Record<string, unknown>;
    }
    const updates: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    if (patch.status !== undefined) updates.status = patch.status;
    if (patch.playerCount !== undefined) updates.playerCount = patch.playerCount;
    if (patch.framesPlayed !== undefined) updates.framesPlayed = patch.framesPlayed;
    if (patch.menuItems !== undefined) updates.menuItems = patch.menuItems;
    if (patch.menuSubtotalPaisa !== undefined) updates.menuSubtotalPaisa = patch.menuSubtotalPaisa;
    if (patch.playFeePaisa !== undefined) updates.playFeePaisa = patch.playFeePaisa;
    if (patch.endRequestedAt !== undefined) updates.endRequestedAt = patch.endRequestedAt;
    if (patch.endedAt !== undefined) updates.endedAt = patch.endedAt;
    if (patch.durationSeconds !== undefined) updates.durationSeconds = patch.durationSeconds;
    if (patch.finalAmountPaisa !== undefined) updates.finalAmountPaisa = patch.finalAmountPaisa;
    if (patch.paymentMethod !== undefined) updates.paymentMethod = patch.paymentMethod;
    if (patch.paidNowPaisa !== undefined) updates.paidNowPaisa = patch.paidNowPaisa;
    if (patch.paidNowMethod !== undefined) updates.paidNowMethod = patch.paidNowMethod;
    if (patch.creditAmountPaisa !== undefined) updates.creditAmountPaisa = patch.creditAmountPaisa;
    if (patch.settledByAccountId !== undefined) updates.settledByAccountId = patch.settledByAccountId;
    if (patch.settledByName !== undefined) updates.settledByName = patch.settledByName;
    if (patch.paidAt !== undefined) updates.paidAt = patch.paidAt;

    const mapped = mapSessionDoc({ id: sessionId, ...existing, ...updates });
    const { sessionTokenHash: _h, ...safe } = mapped;
    void _h;
    await Promise.all([
      setDoc(ref, updates, { merge: true }),
      syncSessionToFirestore(mapped.clubId, safe),
    ]);
    return mapped;
  },

  async savePushSubscription(sub: PushSubscriptionRecord) {
    const db = requireFirestore();
    await setDoc(
      doc(db, "clubs", sub.clubId, "push_subscriptions", sub.id),
      {
        ...sub,
        deviceType: sub.deviceType === "mobile" ? "mobile" : "desktop",
        updatedAt: sub.updatedAt || new Date().toISOString(),
      },
      { merge: true }
    );
  },

  async listClubPushSubscriptions(clubId: string) {
    const db = requireFirestore();
    const snap = await getDocs(collection(db, "clubs", clubId, "push_subscriptions"));
    const items: PushSubscriptionRecord[] = [];
    for (const d of snap.docs) {
      const raw = d.data() as Record<string, unknown>;
      const keys = (raw.keys || {}) as Record<string, unknown>;
      if (!raw.endpoint || !keys.p256dh || !keys.auth) continue;
      const ua = raw.userAgent ? String(raw.userAgent) : null;
      const rawType = raw.deviceType ? String(raw.deviceType) : "";
      const deviceType: "mobile" | "desktop" =
        rawType === "mobile" || rawType === "desktop"
          ? rawType
          : ua && /android|iphone|ipad|ipod|mobile|blackberry|iemobile|opera mini|webos|windows phone|tablet/i.test(ua)
          ? "mobile"
          : "desktop";
      items.push({
        id: d.id,
        clubId: String(raw.clubId || clubId),
        accountId: String(raw.accountId || ""),
        endpoint: String(raw.endpoint),
        keys: {
          p256dh: String(keys.p256dh),
          auth: String(keys.auth),
        },
        deviceType,
        userAgent: ua,
        createdAt: String(raw.createdAt || new Date().toISOString()),
        updatedAt: String(raw.updatedAt || new Date().toISOString()),
      });
    }
    return items;
  },

  async deletePushSubscription(clubId: string, subId: string) {
    const db = requireFirestore();
    await deleteDoc(doc(db, "clubs", clubId, "push_subscriptions", subId)).catch(() => {});
  },

  async listCreditCustomers(clubId: string) {
    const db = requireFirestore();
    const snap = await getDocs(collection(db, "clubs", clubId, "credits"));
    const items: CreditCustomer[] = snap.docs.map((d) => {
      const raw = d.data() as Record<string, unknown>;
      const totalCreditPaisa = Number(raw.totalCreditPaisa ?? 0);
      const totalPaidPaisa = Number(raw.totalPaidPaisa ?? 0);
      const balancePaisa =
        typeof raw.balancePaisa === "number"
          ? raw.balancePaisa
          : Math.max(0, totalCreditPaisa - totalPaidPaisa);
      return {
        id: d.id,
        clubId: String(raw.clubId || clubId),
        name: String(raw.name || "Customer"),
        phone: raw.phone ? String(raw.phone) : null,
        totalCreditPaisa,
        totalPaidPaisa,
        balancePaisa,
        entryCount: Number(raw.entryCount ?? 0),
        lastActivityAt: String(raw.lastActivityAt || raw.updatedAt || raw.createdAt || new Date().toISOString()),
        createdAt: String(raw.createdAt || new Date().toISOString()),
        updatedAt: String(raw.updatedAt || new Date().toISOString()),
      };
    });
    items.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true })
    );
    return items;
  },

  async getCreditCustomer(clubId: string, customerId: string) {
    const db = requireFirestore();
    const snap = await getDoc(doc(db, "clubs", clubId, "credits", customerId));
    if (!snap.exists()) return null;
    const raw = snap.data() as Record<string, unknown>;
    const totalCreditPaisa = Number(raw.totalCreditPaisa ?? 0);
    const totalPaidPaisa = Number(raw.totalPaidPaisa ?? 0);
    const balancePaisa =
      typeof raw.balancePaisa === "number"
        ? raw.balancePaisa
        : Math.max(0, totalCreditPaisa - totalPaidPaisa);
    return {
      id: snap.id,
      clubId: String(raw.clubId || clubId),
      name: String(raw.name || "Customer"),
      phone: raw.phone ? String(raw.phone) : null,
      totalCreditPaisa,
      totalPaidPaisa,
      balancePaisa,
      entryCount: Number(raw.entryCount ?? 0),
      lastActivityAt: String(raw.lastActivityAt || raw.updatedAt || raw.createdAt || new Date().toISOString()),
      createdAt: String(raw.createdAt || new Date().toISOString()),
      updatedAt: String(raw.updatedAt || new Date().toISOString()),
    };
  },

  async createCreditCustomer(customer: CreditCustomer) {
    const db = requireFirestore();
    await setDoc(doc(db, "clubs", customer.clubId, "credits", customer.id), {
      ...customer,
      nameLower: customer.name.trim().toLowerCase(),
    });
    return customer;
  },

  async updateCreditCustomer(
    clubId: string,
    customerId: string,
    patch: CreditCustomerPatch,
    knownCustomer?: CreditCustomer
  ) {
    const db = requireFirestore();
    const ref = doc(db, "clubs", clubId, "credits", customerId);
    let existing: Record<string, unknown>;
    if (knownCustomer) {
      existing = { ...knownCustomer };
    } else {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new Error("Credit customer not found");
      }
      existing = snap.data() as Record<string, unknown>;
    }
    const nowIso = new Date().toISOString();
    const updates: Record<string, unknown> = { updatedAt: nowIso };
    if (patch.name !== undefined) {
      updates.name = patch.name;
      updates.nameLower = patch.name.trim().toLowerCase();
    }
    if (patch.phone !== undefined) updates.phone = patch.phone;
    if (patch.totalCreditPaisa !== undefined) updates.totalCreditPaisa = patch.totalCreditPaisa;
    if (patch.totalPaidPaisa !== undefined) updates.totalPaidPaisa = patch.totalPaidPaisa;
    if (patch.balancePaisa !== undefined) updates.balancePaisa = patch.balancePaisa;
    if (patch.entryCount !== undefined) updates.entryCount = patch.entryCount;
    if (patch.lastActivityAt !== undefined) updates.lastActivityAt = patch.lastActivityAt;

    await setDoc(ref, updates, { merge: true });
    const merged = { ...existing, ...updates };
    const totalCreditPaisa = Number(merged.totalCreditPaisa ?? 0);
    const totalPaidPaisa = Number(merged.totalPaidPaisa ?? 0);
    const balancePaisa =
      typeof merged.balancePaisa === "number"
        ? merged.balancePaisa
        : Math.max(0, totalCreditPaisa - totalPaidPaisa);
    return {
      id: customerId,
      clubId,
      name: String(merged.name || "Customer"),
      phone: merged.phone ? String(merged.phone) : null,
      totalCreditPaisa,
      totalPaidPaisa,
      balancePaisa,
      entryCount: Number(merged.entryCount ?? 0),
      lastActivityAt: String(merged.lastActivityAt || nowIso),
      createdAt: String(merged.createdAt || nowIso),
      updatedAt: nowIso,
    };
  },

  async listCreditEntries(clubId: string, customerId: string) {
    const db = requireFirestore();
    const snap = await getDocs(collection(db, "clubs", clubId, "credits", customerId, "entries"));
    const items: CreditLedgerEntry[] = snap.docs.map((d) => {
      const raw = d.data() as Record<string, unknown>;
      const menuItems = Array.isArray(raw.menuItems)
        ? normalizeMenuItems(
            raw.menuItems as Array<{ id?: string; name: string; qty: number; ratePaisa: number }>
          )
        : [];
      const rawMode = raw.mode ? String(raw.mode) : null;
      const rawBilling = raw.billingType ? String(raw.billingType) : null;
      const rawPm = raw.paymentMethod ? String(raw.paymentMethod) : null;
      const entryType = raw.type === "payment" ? "payment" : "credit_bill";
      const amountPaisa = Number(raw.amountPaisa ?? 0);
      const balanceAfterPaisa = Number(raw.balanceAfterPaisa ?? 0);
      const previousBalancePaisa =
        typeof raw.previousBalancePaisa === "number"
          ? raw.previousBalancePaisa
          : entryType === "payment"
          ? balanceAfterPaisa + amountPaisa
          : Math.max(0, balanceAfterPaisa - amountPaisa);
      return {
        id: d.id,
        clubId: String(raw.clubId || clubId),
        customerId: String(raw.customerId || customerId),
        customerName: String(raw.customerName || "Customer"),
        type: entryType,
        amountPaisa,
        previousBalancePaisa,
        balanceAfterPaisa,
        createdAt: String(raw.createdAt || new Date().toISOString()),
        recordedByName: raw.recordedByName ? String(raw.recordedByName) : raw.recordedBy ? String(raw.recordedBy) : null,
        authorizedBy: raw.authorizedBy ? String(raw.authorizedBy) : null,
        note: raw.note ? String(raw.note) : null,
        sessionId: raw.sessionId ? String(raw.sessionId) : null,
        sessionNumber:
          raw.sessionNumber !== null && raw.sessionNumber !== undefined ? Number(raw.sessionNumber) : null,
        tableId: raw.tableId ? String(raw.tableId) : null,
        tableName: raw.tableName ? String(raw.tableName) : null,
        mode: rawMode === "pool" || rawMode === "snooker" ? (rawMode as TableMode) : null,
        billingType:
          rawBilling === "frame" || rawBilling === "minute" ? (rawBilling as TableBillingType) : null,
        durationSeconds:
          raw.durationSeconds !== null && raw.durationSeconds !== undefined
            ? Number(raw.durationSeconds)
            : null,
        ratePerMinutePaisa:
          raw.ratePerMinutePaisa !== null && raw.ratePerMinutePaisa !== undefined
            ? Number(raw.ratePerMinutePaisa)
            : null,
        framesPlayed:
          raw.framesPlayed !== null && raw.framesPlayed !== undefined ? Number(raw.framesPlayed) : null,
        ratePerFramePaisa:
          raw.ratePerFramePaisa !== null && raw.ratePerFramePaisa !== undefined
            ? Number(raw.ratePerFramePaisa)
            : null,
        menuItems,
        menuSubtotalPaisa: Number(raw.menuSubtotalPaisa ?? calculateMenuSubtotalPaisa(menuItems)),
        playFeePaisa: Number(raw.playFeePaisa ?? 0),
        paymentMethod:
          rawPm === "cash" || rawPm === "esewa" || rawPm === "khalti" || rawPm === "bank_qr"
            ? (rawPm as CreditRepaymentMethod)
            : null,
        totalBillPaisa:
          raw.totalBillPaisa !== null && raw.totalBillPaisa !== undefined
            ? Number(raw.totalBillPaisa)
            : null,
        paidNowPaisa:
          raw.paidNowPaisa !== null && raw.paidNowPaisa !== undefined
            ? Number(raw.paidNowPaisa)
            : null,
        paidNowMethod: raw.paidNowMethod ? (String(raw.paidNowMethod) as PaidNowMethod) : null,
      };
    });
    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return items;
  },

  async addCreditEntry(entry: CreditLedgerEntry) {
    const db = requireFirestore();
    const firestorePayload: Record<string, unknown> = {
      ...entry,
      recordedBy: entry.recordedByName,
      previousBalance: paisaToRupees(entry.previousBalancePaisa),
      newBalance: paisaToRupees(entry.balanceAfterPaisa),
    };
    if (entry.type === "payment") {
      firestorePayload.amountPaid = paisaToRupees(entry.amountPaisa);
    }
    if (typeof entry.totalBillPaisa === "number") {
      firestorePayload.totalBill = paisaToRupees(entry.totalBillPaisa);
    }
    if (typeof entry.paidNowPaisa === "number") {
      firestorePayload.paidNow = paisaToRupees(entry.paidNowPaisa);
    }
    await setDoc(
      doc(db, "clubs", entry.clubId, "credits", entry.customerId, "entries", entry.id),
      firestorePayload
    );
    return entry;
  },

  async listClubExpenses(clubId: string) {
    const db = requireFirestore();
    const snap = await getDocs(collection(db, "clubs", clubId, "expenses"));
    const items: ClubExpense[] = snap.docs.map((d) => {
      const raw = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        clubId: String(raw.clubId || clubId),
        category: String(raw.category || "Other"),
        item: String(raw.item || ""),
        amountPaisa: Number(raw.amountPaisa ?? 0),
        expenseDate: String(raw.expenseDate || new Date().toISOString().slice(0, 10)),
        recordedByName: raw.recordedByName ? String(raw.recordedByName) : null,
        createdAt: String(raw.createdAt || new Date().toISOString()),
        updatedAt: String(raw.updatedAt || new Date().toISOString()),
      };
    });
    items.sort((a, b) => {
      if (b.expenseDate !== a.expenseDate) return b.expenseDate.localeCompare(a.expenseDate);
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
    return items;
  },

  async createClubExpense(expense: ClubExpense) {
    const db = requireFirestore();
    await setDoc(doc(db, "clubs", expense.clubId, "expenses", expense.id), {
      ...expense,
      amountRupees: paisaToRupees(expense.amountPaisa),
    });
    return expense;
  },

  async deleteClubExpense(clubId: string, expenseId: string) {
    const db = requireFirestore();
    await deleteDoc(doc(db, "clubs", clubId, "expenses", expenseId)).catch(() => {});
  },
};
