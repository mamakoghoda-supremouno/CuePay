import { cookies } from "next/headers";
import crypto from "node:crypto";
import { getStore, newId, PLATFORM_OWNER_EMAIL } from "@/lib/db";
import type { StoredAccount } from "@/lib/db/store";
import {
  hashPassword,
  hmacSha256Hex,
  sha256,
  signPayload,
  timingSafeEqualHex,
  verifyPassword,
  verifySignedPayload,
} from "@/lib/crypto";
import { isValidEmailAddress } from "@/lib/validators";
import { slugify } from "@/lib/utils";
import type { AccountStatus, HouseAccount, OtpPurpose } from "@/lib/types";

export const ACCOUNT_COOKIE_NAME = "cuepay_account_device";
export const LEGACY_ACCOUNT_COOKIE_NAME = "qpay_account_device";
export const PLAYER_TOKEN_COOKIE_PREFIX = "cuepay_sess_";
export const LEGACY_PLAYER_TOKEN_COOKIE_PREFIX = "qpay_sess_";
/** 10-year persistent device cookie (stays signed in until manually logged out or cookies cleared) */
export const SESSION_COOKIE_TTL_SECONDS = 60 * 60 * 24 * 3650;
export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OTP_MAX_ATTEMPTS = 5;
export const DEFAULT_CLUB_NAME = "My Snooker Club";

export function isPendingAccountStatus(status: AccountStatus | string | null | undefined): boolean {
  return status === "pending" || status === "pending_verification";
}

export class AuthError extends Error {
  status: number;
  code: string;
  meta?: Record<string, unknown>;
  constructor(message: string, status = 401, code = "AUTH_ERROR", meta?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.meta = meta;
  }
}

function toSafeAccount(acc: StoredAccount): HouseAccount {
  const { passwordHash: _pw, ...safe } = acc;
  void _pw;
  return safe;
}

function shouldUseSecureCookies(): boolean {
  const baseUrl =
    process.env.NEXT_PUBLIC_BASE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.URL ||
    "";
  if (baseUrl.startsWith("https://")) return true;
  if (baseUrl.startsWith("http://")) return false;
  return Boolean(process.env.VERCEL || process.env.NETLIFY || process.env.NODE_ENV === "production");
}

function getOtpHmacSecret(): string {
  return (
    process.env.CUEPAY_AUTH_SECRET ||
    process.env.QPAY_AUTH_SECRET ||
    "dev-cuepay-auth-secret-change-in-production-32bytes"
  );
}

function hashOtpCode(email: string, purpose: OtpPurpose, code: string): string {
  return hmacSha256Hex(`${email.trim().toLowerCase()}:${purpose}:${code.trim()}`, getOtpHmacSecret());
}

export function getConfiguredOwnerEmail(): string {
  return (
    process.env.ADMIN_OWNER_EMAIL ||
    process.env.CUEPAY_OWNER_EMAIL ||
    PLATFORM_OWNER_EMAIL
  )
    .trim()
    .toLowerCase();
}

function getConfiguredMasterPin(): string {
  return (process.env.MASTER_LOGIN_PIN || "8431645").trim();
}

export function isPlatformOwnerAccount(account: HouseAccount | null | undefined): boolean {
  if (!account) return false;
  return (
    account.role === "platform_owner" &&
    (account.email || "").trim().toLowerCase() === getConfiguredOwnerEmail()
  );
}

async function generateUniqueClubSlug(seed: string): Promise<string> {
  const store = getStore();
  const base = slugify(seed) || "snooker-club";
  let candidate = base;
  let suffix = 2;
  while (await store.clubSlugExists(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

async function generateUniqueInternalUsername(email: string): Promise<string> {
  const store = getStore();
  const local = email.split("@")[0].replace(/[^a-z0-9._-]/g, "").slice(0, 24) || "club";
  let candidate = local;
  let suffix = 2;
  while (await store.usernameExists(candidate)) {
    candidate = `${local}_${suffix}`;
    suffix += 1;
  }
  return candidate;
}

/**
 * Manager Sign Up:
 * Requires valid unique email + private password (scrypt-hashed immediately).
 * Creates account with status `pending_verification` awaiting owner approval.
 */
export async function registerClubByEmail(input: {
  email: string;
  password: string;
  clubName?: string;
  role?: "manager" | "waiter";
}): Promise<HouseAccount> {
  const cleanEmail = (input.email || "").trim().toLowerCase();
  const password = input.password || "";
  const cleanClubName = (input.clubName || "").trim() || DEFAULT_CLUB_NAME;
  const cleanRole = input.role === "waiter" ? "waiter" : "manager";

  if (!isValidEmailAddress(cleanEmail)) {
    throw new AuthError(
      "Please enter a valid Gmail or email address.",
      400,
      "INVALID_EMAIL"
    );
  }
  if (password.length < 8) {
    throw new AuthError("Password must be at least 8 characters long.", 400, "WEAK_PASSWORD");
  }
  if (cleanEmail === getConfiguredOwnerEmail()) {
    throw new AuthError("This email address is already registered.", 409, "EMAIL_TAKEN");
  }

  const store = getStore();
  const dupEmail = await store.getAccountByEmail(cleanEmail);
  if (dupEmail) {
    throw new AuthError(
      "This email address is already registered. Please sign in instead.",
      409,
      "EMAIL_TAKEN"
    );
  }

  const emailLocal = cleanEmail.split("@")[0] || "club";
  const slugSeed = (input.clubName || "").trim() ? cleanClubName : emailLocal;

  let clubId: string | null = null;
  if (cleanRole === "waiter" && (input.clubName || "").trim()) {
    const matchedClub = await store.findClubByName(cleanClubName);
    if (matchedClub) {
      clubId = matchedClub.id;
    }
  }

  if (!clubId) {
    clubId = newId("club");
    const clubSlug = await generateUniqueClubSlug(slugSeed);
    await store.createClubWithTables({
      id: clubId,
      clubSlug,
      clubName: cleanClubName,
      tableCount: 5,
    });
  }

  const internalUsername = await generateUniqueInternalUsername(cleanEmail);
  const accountId = newId("acc");

  try {
    const created = await store.createAccount({
      id: accountId,
      clubId,
      username: internalUsername,
      fullName: cleanClubName,
      email: cleanEmail,
      clubName: cleanClubName,
      passwordHash: hashPassword(password),
      passwordSet: true,
      role: cleanRole,
    });
    return toSafeAccount(created);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("UNIQUE") && msg.toLowerCase().includes("email")) {
      throw new AuthError("This email address is already registered.", 409, "EMAIL_TAKEN");
    }
    throw err;
  }
}

export async function getAccountByEmail(email: string, nowMs = Date.now()): Promise<HouseAccount | null> {
  const clean = (email || "").trim().toLowerCase();
  if (!clean) return null;
  const found = await getStore().getAccountByEmail(clean, nowMs);
  return found ? toSafeAccount(found) : null;
}

function assertManagerAccountActive(account: HouseAccount) {
  if (isPendingAccountStatus(account.status)) {
    throw new AuthError(
      "Your account is registered and awaiting owner approval.",
      403,
      "ACCOUNT_PENDING",
      {
        accountStatus: "pending_verification",
        clubName: account.clubName,
        email: account.email,
      }
    );
  }
  if (account.status === "suspended") {
    throw new AuthError(
      "This account has been locked. Please contact support to unlock access.",
      403,
      "ACCOUNT_SUSPENDED",
      {
        accountStatus: "suspended",
        clubName: account.clubName,
        email: account.email,
      }
    );
  }
  if (account.isExpired) {
    throw new AuthError(
      "Subscribe to Continue — Request Paid Verification.",
      402,
      "SUBSCRIPTION_EXPIRED",
      {
        accountStatus: "expired",
        subscriptionTier: account.subscriptionTier,
        clubName: account.clubName,
        email: account.email,
        subscriptionExpiresAt: account.subscriptionExpiresAt,
      }
    );
  }
}

/**
 * Legacy helper for pre-existing approved accounts that had not yet set a password.
 */
export async function setupManagerPassword(params: {
  email: string;
  password: string;
  nowMs?: number;
}): Promise<HouseAccount> {
  const nowMs = params.nowMs ?? Date.now();
  const cleanEmail = (params.email || "").trim().toLowerCase();
  const password = params.password || "";

  if (!isValidEmailAddress(cleanEmail)) {
    throw new AuthError("Please enter a valid email address.", 400, "INVALID_EMAIL");
  }
  if (password.length < 8) {
    throw new AuthError("Password must be at least 8 characters long.", 400, "WEAK_PASSWORD");
  }
  if (cleanEmail === getConfiguredOwnerEmail()) {
    throw new AuthError("Invalid credentials.", 403, "FORBIDDEN");
  }

  const store = getStore();
  const stored = await store.getAccountByEmail(cleanEmail, nowMs);
  if (!stored) {
    throw new AuthError("This email address is not registered yet.", 404, "EMAIL_NOT_FOUND");
  }
  const account = toSafeAccount(stored);
  if (isPlatformOwnerAccount(account)) {
    throw new AuthError("Invalid credentials.", 403, "FORBIDDEN");
  }

  assertManagerAccountActive(account);

  if (account.passwordSet) {
    throw new AuthError(
      "A private password is already set for this account. Sign in with your password instead.",
      409,
      "PASSWORD_ALREADY_SET"
    );
  }

  const updated = await store.updateAccount(
    account.id,
    {
      passwordHash: hashPassword(password),
      passwordSet: true,
      incrementSessionVersion: true,
    },
    nowMs
  );
  return toSafeAccount(updated);
}

/**
 * Unified Sign In (Owner + Managers):
 * - If email matches configured owner email (hridayaadhikari700@gmail.com / ADMIN_OWNER_EMAIL):
 *   validates password server-side against MASTER_LOGIN_PIN (fallback: 8431645), skips OTP & verification,
 *   and returns `{ account: owner, pending: false, isOwner: true }` for permanent 10-year session cookie.
 * - Otherwise (Managers):
 *   verifies scrypt password hash, returns `{ account, pending: true, isOwner: false }` if awaiting verification,
 *   or `{ account, pending: false, isOwner: false }` if active & unexpired.
 */
export async function loginManagerWithPassword(params: {
  email: string;
  password: string;
  nowMs?: number;
}): Promise<{ account: HouseAccount; pending: boolean; isOwner: boolean }> {
  const nowMs = params.nowMs ?? Date.now();
  const cleanEmail = (params.email || "").trim().toLowerCase();
  const password = (params.password || "").trim();

  if (!isValidEmailAddress(cleanEmail)) {
    throw new AuthError("Please enter a valid email address.", 400, "INVALID_EMAIL");
  }
  if (!password) {
    throw new AuthError("Please enter your password.", 400, "PASSWORD_REQUIRED");
  }

  // Automatic Owner login by email + server-side passcode (skips OTP & verification)
  if (cleanEmail === getConfiguredOwnerEmail()) {
    const expectedPin = getConfiguredMasterPin();
    if (!timingSafeEqualHex(sha256(password), sha256(expectedPin))) {
      throw new AuthError("Incorrect email or password. Please try again.", 401, "INVALID_CREDENTIALS");
    }
    const owner = await getAccountByEmail(cleanEmail, nowMs);
    if (!owner || !isPlatformOwnerAccount(owner)) {
      throw new AuthError("Account unavailable.", 500, "OWNER_MISSING");
    }
    return { account: owner, pending: false, isOwner: true };
  }

  const stored = await getStore().getAccountByEmail(cleanEmail, nowMs);
  if (!stored) {
    throw new AuthError("Incorrect email or password. Please try again.", 401, "INVALID_CREDENTIALS");
  }

  const account = toSafeAccount(stored);
  if (isPlatformOwnerAccount(account)) {
    throw new AuthError("Incorrect email or password. Please try again.", 401, "INVALID_CREDENTIALS");
  }

  if (!account.passwordSet) {
    throw new AuthError(
      "Please set your private password to continue.",
      409,
      "PASSWORD_NOT_SET",
      {
        accountStatus: "needs_password",
        email: account.email,
        clubName: account.clubName,
      }
    );
  }

  if (!verifyPassword(params.password, stored.passwordHash)) {
    throw new AuthError("Incorrect email or password. Please try again.", 401, "INVALID_CREDENTIALS");
  }

  if (isPendingAccountStatus(account.status)) {
    return { account, pending: true, isOwner: false };
  }

  assertManagerAccountActive(account);
  return { account, pending: false, isOwner: false };
}

/**
 * Private manager self-service password reset using a 6-digit OTP sent to the manager's email.
 * Works for active, trial, pending, or expired manager accounts (blocks locked/suspended accounts).
 */
export async function resetManagerPasswordWithOtp(params: {
  email: string;
  code: string;
  newPassword: string;
  nowMs?: number;
}): Promise<HouseAccount> {
  const nowMs = params.nowMs ?? Date.now();
  const cleanEmail = (params.email || "").trim().toLowerCase();
  if (cleanEmail === getConfiguredOwnerEmail()) {
    throw new AuthError("Platform owner passcode is managed via server configuration.", 403, "FORBIDDEN");
  }
  if ((params.newPassword || "").length < 8) {
    throw new AuthError("New password must be at least 8 characters long.", 400, "WEAK_PASSWORD");
  }

  const { account } = await verifyLoginOtp({
    email: cleanEmail,
    code: params.code,
    scope: "manager",
    forPasswordReset: true,
    nowMs,
  });

  const updated = await getStore().updateAccount(
    account.id,
    {
      passwordHash: hashPassword(params.newPassword),
      passwordSet: true,
      incrementSessionVersion: true,
    },
    nowMs
  );
  return toSafeAccount(updated);
}

/**
 * Authenticated Change Password (always available when logged in):
 * Verifies current password server-side, hashes with scrypt (same method as Sign Up),
 * updates Firestore, and preserves the current device's persistent session.
 */
export async function changeAuthenticatedPassword(params: {
  accountId: string;
  currentPassword: string;
  newPassword: string;
  nowMs?: number;
}): Promise<HouseAccount> {
  const nowMs = params.nowMs ?? Date.now();
  const currentPassword = params.currentPassword || "";
  const newPassword = params.newPassword || "";

  if (!currentPassword) {
    throw new AuthError("Please enter your current password.", 400, "CURRENT_PASSWORD_REQUIRED");
  }
  if (newPassword.length < 8) {
    throw new AuthError("New password must be at least 8 characters long.", 400, "WEAK_PASSWORD");
  }
  if (currentPassword === newPassword) {
    throw new AuthError("New password must be different from your current password.", 400, "SAME_PASSWORD");
  }

  const store = getStore();
  const stored = await store.getAccountById(params.accountId, nowMs);
  if (!stored) {
    throw new AuthError("Account not found.", 404, "ACCOUNT_NOT_FOUND");
  }
  if (stored.role === "platform_owner") {
    throw new AuthError(
      "Platform owner passcode is configured via server environment variable (MASTER_LOGIN_PIN).",
      403,
      "OWNER_PASSCODE_ENV"
    );
  }
  if (stored.status === "suspended") {
    throw new AuthError("This account is locked.", 403, "ACCOUNT_SUSPENDED");
  }
  if (!stored.passwordSet || !verifyPassword(currentPassword, stored.passwordHash)) {
    throw new AuthError("Current password is incorrect.", 401, "INVALID_CURRENT_PASSWORD");
  }

  // Update passwordHash in Firestore while keeping sessionVersion intact so this device stays signed in seamlessly
  const updated = await store.updateAccount(
    stored.id,
    {
      passwordHash: hashPassword(newPassword),
      passwordSet: true,
      incrementSessionVersion: false,
    },
    nowMs
  );
  return toSafeAccount(updated);
}

/**
 * OTP issuance (used for manager self-service password reset & legacy OTP compatibility).
 */
export async function issueLoginOtp(params: {
  email: string;
  scope?: "manager" | "owner";
  forPasswordReset?: boolean;
  nowMs?: number;
}): Promise<{
  otpId: string;
  code: string;
  email: string;
  purpose: OtpPurpose;
  account: HouseAccount;
  isOwner: boolean;
  expiresAt: string;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const cleanEmail = (params.email || "").trim().toLowerCase();
  const scope = params.scope ?? "manager";
  const ownerEmail = getConfiguredOwnerEmail();

  if (!isValidEmailAddress(cleanEmail)) {
    throw new AuthError("Please enter a valid email address.", 400, "INVALID_EMAIL");
  }

  const isOwnerEmail = cleanEmail === ownerEmail;
  if (scope === "owner" && !isOwnerEmail) {
    throw new AuthError("Unauthorized.", 403, "OWNER_ONLY");
  }
  if (params.forPasswordReset && isOwnerEmail) {
    throw new AuthError(
      "Platform owner passcode cannot be reset via email. Update MASTER_LOGIN_PIN in server settings.",
      403,
      "OWNER_PASSCODE_ENV"
    );
  }

  const account = await getAccountByEmail(cleanEmail, nowMs);
  if (!account) {
    throw new AuthError("No account is registered with this email address.", 404, "EMAIL_NOT_FOUND");
  }

  const isOwner = isPlatformOwnerAccount(account);
  const purpose: OtpPurpose = isOwner ? "owner_login" : "manager_login";

  if (!isOwner) {
    if (params.forPasswordReset) {
      if (account.status === "suspended") {
        throw new AuthError(
          "This account is currently locked and cannot reset its password.",
          403,
          "ACCOUNT_SUSPENDED"
        );
      }
    } else {
      assertManagerAccountActive(account);
    }
  }

  const code = String(crypto.randomInt(100_000, 1_000_000));
  const codeHash = hashOtpCode(cleanEmail, purpose, code);
  const otpId = newId("otp");
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + OTP_TTL_MS).toISOString();

  await getStore().saveOtp({
    id: otpId,
    email: cleanEmail,
    purpose,
    codeHash,
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    expiresAt,
    consumedAt: null,
    createdAt: nowIso,
  });

  return {
    otpId,
    code,
    email: cleanEmail,
    purpose,
    account,
    isOwner,
    expiresAt,
  };
}

export async function verifyLoginOtp(params: {
  email: string;
  code: string;
  scope?: "manager" | "owner";
  forPasswordReset?: boolean;
  nowMs?: number;
}): Promise<{
  account: HouseAccount;
  isOwner: boolean;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const cleanEmail = (params.email || "").trim().toLowerCase();
  const cleanCode = (params.code || "").trim();
  const scope = params.scope ?? "manager";
  const ownerEmail = getConfiguredOwnerEmail();

  if (!isValidEmailAddress(cleanEmail)) {
    throw new AuthError("Please enter a valid email address.", 400, "INVALID_EMAIL");
  }
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new AuthError("Please enter a valid 6-digit verification code.", 400, "INVALID_OTP_FORMAT");
  }

  const isOwnerEmail = cleanEmail === ownerEmail;
  if (scope === "owner" && !isOwnerEmail) {
    throw new AuthError("Unauthorized.", 403, "OWNER_ONLY");
  }

  const purpose: OtpPurpose = isOwnerEmail ? "owner_login" : "manager_login";
  const nowIso = new Date(nowMs).toISOString();
  const store = getStore();

  const row = await store.getLatestActiveOtp(cleanEmail, purpose);
  if (!row) {
    throw new AuthError(
      "No active verification code found. Please request a new 6-digit code.",
      401,
      "OTP_NOT_FOUND"
    );
  }

  if (nowMs > new Date(row.expiresAt).getTime()) {
    await store.updateOtp(cleanEmail, purpose, row.id, { consumedAt: nowIso });
    throw new AuthError(
      "This 6-digit code has expired (valid for 10 minutes). Please request a new code.",
      401,
      "OTP_EXPIRED"
    );
  }

  if (row.attempts >= row.maxAttempts) {
    await store.updateOtp(cleanEmail, purpose, row.id, { consumedAt: nowIso });
    throw new AuthError(
      "Too many incorrect code attempts. Please request a new 6-digit code.",
      429,
      "OTP_LOCKED"
    );
  }

  const expectedHash = hashOtpCode(cleanEmail, purpose, cleanCode);
  if (!timingSafeEqualHex(expectedHash, row.codeHash)) {
    const nextAttempts = row.attempts + 1;
    await store.updateOtp(cleanEmail, purpose, row.id, {
      attempts: nextAttempts,
      consumedAt: nextAttempts >= row.maxAttempts ? nowIso : undefined,
    });
    throw new AuthError("Incorrect 6-digit verification code. Please try again.", 401, "INVALID_OTP");
  }

  await store.updateOtp(cleanEmail, purpose, row.id, { consumedAt: nowIso });

  const account = await getAccountByEmail(cleanEmail, nowMs);
  if (!account) {
    throw new AuthError("Account no longer exists.", 404, "EMAIL_NOT_FOUND");
  }
  const isOwner = isPlatformOwnerAccount(account);
  if (!isOwner) {
    if (params.forPasswordReset) {
      if (account.status === "suspended") {
        throw new AuthError("This account is currently locked.", 403, "ACCOUNT_SUSPENDED");
      }
    } else {
      assertAccountCanAccessClubDashboard(account);
    }
  }

  return { account, isOwner };
}

export async function getAccountById(accountId: string, nowMs = Date.now()): Promise<HouseAccount | null> {
  const found = await getStore().getAccountById(accountId, nowMs);
  return found ? toSafeAccount(found) : null;
}

export async function setAccountCookie(accountId: string, sessionVersion = 1) {
  const token = signPayload({ accountId, sessionVersion }, SESSION_COOKIE_TTL_SECONDS);
  const cookieStore = await cookies();
  cookieStore.set(ACCOUNT_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(),
    path: "/",
    maxAge: SESSION_COOKIE_TTL_SECONDS,
  });
  try {
    cookieStore.delete(LEGACY_ACCOUNT_COOKIE_NAME);
  } catch {
    // ignore
  }
}

export async function clearAccountCookie() {
  const cookieStore = await cookies();
  cookieStore.delete(ACCOUNT_COOKIE_NAME);
  try {
    cookieStore.delete(LEGACY_ACCOUNT_COOKIE_NAME);
  } catch {
    // ignore
  }
}

export async function getAuthenticatedSession(): Promise<{
  account: HouseAccount | null;
  revokedByLock: boolean;
}> {
  const cookieStore = await cookies();
  const raw =
    cookieStore.get(ACCOUNT_COOKIE_NAME)?.value ||
    cookieStore.get(LEGACY_ACCOUNT_COOKIE_NAME)?.value;
  if (!raw) return { account: null, revokedByLock: false };

  const parsed = verifySignedPayload<{ accountId: string; sessionVersion?: number }>(raw);
  if (!parsed?.accountId) return { account: null, revokedByLock: false };

  const account = await getAccountById(parsed.accountId);
  if (!account) return { account: null, revokedByLock: false };

  if (account.status === "suspended") {
    return { account, revokedByLock: true };
  }
  if (
    typeof parsed.sessionVersion === "number" &&
    parsed.sessionVersion !== account.sessionVersion
  ) {
    return { account: null, revokedByLock: false };
  }

  return { account, revokedByLock: false };
}

export async function getAuthenticatedAccount(): Promise<HouseAccount | null> {
  const { account, revokedByLock } = await getAuthenticatedSession();
  if (revokedByLock) {
    await clearAccountCookie();
    return null;
  }
  return account;
}

export function assertAccountCanAccessClubDashboard(
  account: HouseAccount | null
): { account: HouseAccount; clubId: string } {
  if (!account) {
    throw new AuthError("Sign in to access CuePay", 401, "UNAUTHENTICATED");
  }
  if (isPlatformOwnerAccount(account) || account.role === "platform_owner") {
    throw new AuthError(
      "Master panel is strictly separated from individual snooker club dashboards and vaults.",
      403,
      "OWNER_NO_CLUB_ACCESS"
    );
  }
  if (isPendingAccountStatus(account.status)) {
    throw new AuthError(
      "Your account is registered and awaiting owner approval.",
      403,
      "ACCOUNT_PENDING"
    );
  }
  if (account.status === "suspended") {
    throw new AuthError(
      "Your account has been locked. You have been signed out.",
      403,
      "ACCOUNT_SUSPENDED"
    );
  }
  if (account.isExpired) {
    throw new AuthError(
      "Subscribe to Continue — Request Paid Verification.",
      402,
      "SUBSCRIPTION_EXPIRED"
    );
  }
  if (!account.clubId) {
    throw new AuthError("No isolated club workspace found for this account.", 403, "NO_CLUB_ASSIGNED");
  }
  return { account, clubId: account.clubId };
}

export async function requireClubStaff(): Promise<{ account: HouseAccount; clubId: string }> {
  const { account, revokedByLock } = await getAuthenticatedSession();
  if (revokedByLock) {
    await clearAccountCookie();
    throw new AuthError(
      "Your account has been locked. You have been signed out.",
      403,
      "ACCOUNT_SUSPENDED"
    );
  }
  return assertAccountCanAccessClubDashboard(account);
}

export async function requirePlatformOwner(): Promise<HouseAccount> {
  const account = await getAuthenticatedAccount();
  if (!account || !isPlatformOwnerAccount(account)) {
    throw new AuthError("Master authorization required.", 403, "OWNER_ONLY");
  }
  return account;
}

export async function getAuthenticatedClubStaff(): Promise<{ account: HouseAccount; clubId: string } | null> {
  const { account, revokedByLock } = await getAuthenticatedSession();
  if (revokedByLock) {
    await clearAccountCookie();
    return null;
  }
  if (!account) return null;
  try {
    return assertAccountCanAccessClubDashboard(account);
  } catch {
    return null;
  }
}

export async function setPlayerSessionCookie(sessionId: string, rawToken: string) {
  const cookieStore = await cookies();
  cookieStore.set(`${PLAYER_TOKEN_COOKIE_PREFIX}${sessionId}`, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(),
    path: "/",
    maxAge: 60 * 60 * 48,
  });
}

export async function getPlayerSessionCookie(sessionId: string): Promise<string | null> {
  const cookieStore = await cookies();
  return (
    cookieStore.get(`${PLAYER_TOKEN_COOKIE_PREFIX}${sessionId}`)?.value ??
    cookieStore.get(`${LEGACY_PLAYER_TOKEN_COOKIE_PREFIX}${sessionId}`)?.value ??
    null
  );
}
