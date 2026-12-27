import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  collection,
  doc,
  getDoc,
  getFirestore,
  onSnapshot,
  setDoc,
  type Firestore,
  type Unsubscribe,
} from "firebase/firestore";
import { perMinuteToHourlyPaisa } from "@/lib/billing";
import { paisaToRupees } from "@/lib/money";
import type { HouseAccount, SnookerTable, SubscriptionTier, TableSession } from "@/lib/types";

export interface FirebasePublicConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export function getFirebasePublicConfig(): FirebasePublicConfig {
  return {
    apiKey: (process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "").trim(),
    authDomain: (process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "").trim(),
    projectId: (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "").trim(),
    storageBucket: (process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "").trim(),
    messagingSenderId: (process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "").trim(),
    appId: (process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "").trim(),
  };
}

/**
 * Returns true when Firebase Spark Plan (Cloud Firestore) env vars are configured in .env.local.
 * Works completely on Firebase's free Spark Plan (no credit card / Blaze plan required)
 * and remains 100% separate from CuePay's Gmail SMTP (nodemailer) notification route.
 */
export function isFirebaseConfigured(): boolean {
  const cfg = getFirebasePublicConfig();
  return Boolean(cfg.apiKey && cfg.projectId && cfg.appId);
}

let cachedFirebaseApp: FirebaseApp | null = null;
let cachedFirestoreDb: Firestore | null = null;

export function getFirebaseApp(): FirebaseApp | null {
  if (!isFirebaseConfigured()) return null;
  if (cachedFirebaseApp) return cachedFirebaseApp;
  cachedFirebaseApp =
    getApps().length > 0 ? getApp() : initializeApp(getFirebasePublicConfig());
  return cachedFirebaseApp;
}

export function getFirestoreDb(): Firestore | null {
  const app = getFirebaseApp();
  if (!app) return null;
  if (cachedFirestoreDb) return cachedFirestoreDb;
  cachedFirestoreDb = getFirestore(app);
  return cachedFirestoreDb;
}

function emailDocKey(email: string): string {
  return email.trim().toLowerCase();
}

export interface FirestoreApprovedClubDoc {
  accountId: string;
  clubId: string | null;
  clubName: string;
  email: string;
  status: HouseAccount["status"];
  subscriptionTier: SubscriptionTier;
  sessionVersion: number;
  subscriptionExpiresAt: string | null;
  updatedAt: string;
}

/**
 * Syncs an approved/pending/suspended club status document to Cloud Firestore (`approved_clubs/{email}`).
 * NEVER includes password hashes or private manager credentials.
 */
export async function syncApprovedClubToFirestore(account: HouseAccount): Promise<boolean> {
  const db = getFirestoreDb();
  if (!db || !account.email) return false;
  try {
    const key = emailDocKey(account.email);
    const payload: FirestoreApprovedClubDoc = {
      accountId: account.id,
      clubId: account.clubId,
      clubName: account.clubName || account.fullName,
      email: key,
      status: account.status,
      subscriptionTier: account.subscriptionTier,
      sessionVersion: account.sessionVersion,
      subscriptionExpiresAt: account.subscriptionExpiresAt,
      updatedAt: new Date().toISOString(),
    };
    await setDoc(doc(db, "approved_clubs", key), payload, { merge: true });
    return true;
  } catch (err) {
    console.error("[CuePay Firestore Sync Club Error]", err);
    return false;
  }
}

export async function getApprovedClubFromFirestore(
  email: string
): Promise<FirestoreApprovedClubDoc | null> {
  const db = getFirestoreDb();
  if (!db || !email) return null;
  try {
    const snap = await getDoc(doc(db, "approved_clubs", emailDocKey(email)));
    return snap.exists() ? (snap.data() as FirestoreApprovedClubDoc) : null;
  } catch {
    return null;
  }
}

export function subscribeApprovedClub(
  email: string,
  onChange: (data: FirestoreApprovedClubDoc | null) => void
): Unsubscribe | null {
  const db = getFirestoreDb();
  if (!db || !email) return null;
  return onSnapshot(
    doc(db, "approved_clubs", emailDocKey(email)),
    (snap) => {
      onChange(snap.exists() ? (snap.data() as FirestoreApprovedClubDoc) : null);
    },
    () => {
      // ignore transient Firestore permission/network errors on client
    }
  );
}

/**
 * Syncs a club's live table state (including pending End Game Requests) to Cloud Firestore (`clubs/{clubId}/tables/{tableId}`).
 */
export async function syncTableToFirestore(
  clubId: string,
  table: SnookerTable,
  extra?: { endRequestedAt?: string | null; activeSessionId?: string | null }
): Promise<boolean> {
  const db = getFirestoreDb();
  if (!db) return false;
  try {
    await setDoc(
      doc(db, "clubs", clubId, "tables", table.id),
      {
        id: table.id,
        clubId: table.clubId,
        tableNumber: table.tableNumber,
        tableCode: table.tableCode,
        name: table.name,
        mode: table.mode,
        status: table.status,
        isVisible: table.isVisible,
        customRatePerMinutePaisa: table.customRatePerMinutePaisa,
        customRatePerFramePaisa: table.customRatePerFramePaisa,
        ratePerMin:
          table.customRatePerMinutePaisa !== null
            ? paisaToRupees(table.customRatePerMinutePaisa)
            : null,
        ratePerHr:
          table.customRatePerMinutePaisa !== null
            ? paisaToRupees(perMinuteToHourlyPaisa(table.customRatePerMinutePaisa))
            : null,
        ratePerFrame:
          table.customRatePerFramePaisa !== null
            ? paisaToRupees(table.customRatePerFramePaisa)
            : null,
        endRequestedAt: extra?.endRequestedAt ?? null,
        activeSessionId: extra?.activeSessionId ?? null,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    return true;
  } catch (err) {
    console.error("[CuePay Firestore Sync Table Error]", err);
    return false;
  }
}

/**
 * Real-time Cloud Firestore listener for a club's isolated table collection (`clubs/{clubId}/tables`).
 */
export function subscribeClubTables(
  clubId: string,
  onTables: (tables: Array<Record<string, unknown>>) => void
): Unsubscribe | null {
  const db = getFirestoreDb();
  if (!db) return null;
  return onSnapshot(
    collection(db, "clubs", clubId, "tables"),
    (snapshot) => {
      const items = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      onTables(items);
    },
    () => {
      // ignore transient Firestore permission/network errors on client
    }
  );
}

/**
 * Syncs a live snooker session (including endRequestedAt) to Cloud Firestore (`clubs/{clubId}/sessions/{sessionId}`).
 */
export async function syncSessionToFirestore(
  clubId: string,
  session: Omit<TableSession, "sessionTokenHash">
): Promise<boolean> {
  const db = getFirestoreDb();
  if (!db) return false;
  try {
    await setDoc(
      doc(db, "clubs", clubId, "sessions", session.id),
      {
        ...session,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    return true;
  } catch (err) {
    console.error("[CuePay Firestore Sync Session Error]", err);
    return false;
  }
}

/**
 * Real-time Cloud Firestore listener for a club's isolated sessions collection (`clubs/{clubId}/sessions`).
 */
export function subscribeClubSessions(
  clubId: string,
  onSessions: (sessions: Array<Record<string, unknown>>) => void
): Unsubscribe | null {
  const db = getFirestoreDb();
  if (!db) return null;
  return onSnapshot(
    collection(db, "clubs", clubId, "sessions"),
    (snapshot) => {
      const items = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      onSessions(items);
    },
    () => {
      // ignore transient Firestore permission/network errors on client
    }
  );
}

/**
 * Real-time Cloud Firestore listener for a single live session (`clubs/{clubId}/sessions/{sessionId}`).
 */
export function subscribeClubSession(
  clubId: string,
  sessionId: string,
  onSession: (session: Record<string, unknown> | null) => void
): Unsubscribe | null {
  const db = getFirestoreDb();
  if (!db) return null;
  return onSnapshot(
    doc(db, "clubs", clubId, "sessions", sessionId),
    (snap) => {
      onSession(snap.exists() ? (snap.data() as Record<string, unknown>) : null);
    },
    () => {
      // ignore transient Firestore permission/network errors on client
    }
  );
}

/**
 * Mirrors hashed OTP verification metadata (never plaintext codes) to Cloud Firestore (`email_otps/{email}`).
 */
export async function syncOtpToFirestore(params: {
  id: string;
  email: string;
  purpose: "manager_login" | "owner_login";
  codeHash: string;
  expiresAt: string;
  consumedAt: string | null;
}): Promise<boolean> {
  const db = getFirestoreDb();
  if (!db) return false;
  try {
    await setDoc(
      doc(db, "email_otps", emailDocKey(params.email)),
      {
        ...params,
        email: emailDocKey(params.email),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    return true;
  } catch (err) {
    console.error("[CuePay Firestore Sync OTP Error]", err);
    return false;
  }
}
