import { beforeEach, describe, expect, it } from "vitest";
import { getDb, isUsingFirestorePrimary, resetDbForTests } from "@/lib/db";
import { getSqliteDbPath } from "@/lib/db/sqlite";
import {
  assertAccountCanAccessClubDashboard,
  AuthError,
  changeAuthenticatedPassword,
  getAccountById,
  isPlatformOwnerAccount,
  issueLoginOtp,
  loginManagerWithPassword,
  registerClubByEmail,
  resetManagerPasswordWithOtp,
  SESSION_COOKIE_TTL_SECONDS,
} from "@/lib/auth";
import {
  dismissEndGameRequest,
  endTableSession,
  getDashboardSnapshot,
  getLivePlayerSession,
  HouseEngineError,
  listAllManagedAccounts,
  manageAccountSubscription,
  requestEndTableSession,
  settleTablePayment,
  startTableSession,
  TRIAL_DURATION_MS,
  updateClubThemeMode,
  updateSessionPlayerCount,
  updateVaultSettings,
} from "@/lib/house-engine";
import { realtimeBus, type HouseRealtimeEvent } from "@/lib/realtime";
import { createSignedEmailActionToken, verifySignedEmailActionToken } from "@/lib/mailer";
import { isFirebaseConfigured } from "@/lib/firebase";

describe("CuePay Unified Auth + Millisecond Clock Sync + Pre-Launch Suite", () => {
  beforeEach(() => {
    resetDbForTests(":memory:");
  });

  it("AC-1: Unified Sign In logs Owner straight in with hridayaadhikari700@gmail.com + 8431645 (no OTP, 10-year cookie) and zero club access", async () => {
    const db = getDb();
    expect((db.prepare("SELECT COUNT(*) as c FROM house_clubs").get() as { c: number }).c).toBe(0);
    // 10-year permanent device cookie TTL
    expect(SESSION_COOKIE_TTL_SECONDS).toBe(60 * 60 * 24 * 3650);

    // Wrong Owner passcode rejected
    await expect(
      loginManagerWithPassword({ email: "hridayaadhikari700@gmail.com", password: "wrongpass" })
    ).rejects.toThrow(AuthError);

    // Default Owner credentials (hridayaadhikari700@gmail.com + 8431645) sign in directly without OTP
    const verified = await loginManagerWithPassword({
      email: "HRIDAYAADHIKARI700@GMAIL.COM",
      password: "8431645",
    });
    expect(verified.isOwner).toBe(true);
    expect(verified.pending).toBe(false);
    expect(isPlatformOwnerAccount(verified.account)).toBe(true);
    expect(verified.account.email).toBe("hridayaadhikari700@gmail.com");

    // Respects MASTER_LOGIN_PIN env override
    const prevPin = process.env.MASTER_LOGIN_PIN;
    try {
      process.env.MASTER_LOGIN_PIN = "9911223";
      await expect(
        loginManagerWithPassword({ email: "hridayaadhikari700@gmail.com", password: "8431645" })
      ).rejects.toThrow(AuthError);
      const customVerified = await loginManagerWithPassword({
        email: "hridayaadhikari700@gmail.com",
        password: "9911223",
      });
      expect(customVerified.isOwner).toBe(true);
    } finally {
      if (prevPin === undefined) delete process.env.MASTER_LOGIN_PIN;
      else process.env.MASTER_LOGIN_PIN = prevPin;
    }

    // Owner still has strictly zero access to any club dashboard or vault
    expect(() => assertAccountCanAccessClubDashboard(verified.account)).toThrow(AuthError);
  });

  it("AC-2: Manager Sign Up (Email + Private scrypt Password) -> pending_verification -> Owner Approval (2-Day Trial) -> Multi-QR Vault -> Instant Lockout", async () => {
    await expect(registerClubByEmail({ email: "fake@gamil.com", password: "StrongPassword1!" })).rejects.toThrow(AuthError);
    await expect(registerClubByEmail({ email: "", password: "StrongPassword1!" })).rejects.toThrow(AuthError);
    await expect(registerClubByEmail({ email: "alpha.club@gmail.com", password: "short" })).rejects.toThrow(AuthError);

    const clubA = await registerClubByEmail({
      email: "alpha.club@gmail.com",
      password: "MyPrivateCuePayPassword!",
    });
    expect(clubA.status).toBe("pending_verification");
    expect(clubA.passwordSet).toBe(true);
    expect("passwordHash" in (clubA as unknown as Record<string, unknown>)).toBe(false);

    await expect(
      registerClubByEmail({ email: "ALPHA.CLUB@GMAIL.COM", password: "AnotherPassword1!" })
    ).rejects.toThrow(AuthError);

    const clubB = await registerClubByEmail({
      email: "beta.club@outlook.com",
      password: "BetaClubPassword1!",
    });
    const t0 = new Date("2026-12-25T10:00:00.000Z").getTime();

    await expect(
      loginManagerWithPassword({ email: "alpha.club@gmail.com", password: "WrongPassword!", nowMs: t0 })
    ).rejects.toThrow(AuthError);

    const pendingLogin = await loginManagerWithPassword({
      email: "ALPHA.CLUB@GMAIL.COM",
      password: "MyPrivateCuePayPassword!",
      nowMs: t0,
    });
    expect(pendingLogin.pending).toBe(true);
    expect(pendingLogin.isOwner).toBe(false);
    expect(pendingLogin.account.status).toBe("pending_verification");

    expect(() => assertAccountCanAccessClubDashboard(pendingLogin.account)).toThrow(AuthError);

    const approvedA = (await manageAccountSubscription({
      accountId: clubA.id,
      action: "approve",
      ownerEmail: "hridayaadhikari700@gmail.com",
      serverNow: new Date(t0),
    }))!;
    expect(approvedA.status).toBe("active");
    expect(approvedA.subscriptionTier).toBe("trial");
    expect(approvedA.hoursRemaining).toBe(48);
    expect(approvedA.daysRemaining).toBe(2);

    const ownerViewAccounts = await listAllManagedAccounts(t0 + 2000);
    for (const acc of ownerViewAccounts) {
      expect("password_hash" in (acc as unknown as Record<string, unknown>)).toBe(false);
      expect("passwordHash" in (acc as unknown as Record<string, unknown>)).toBe(false);
    }

    const loggedIn = await loginManagerWithPassword({
      email: "alpha.club@gmail.com",
      password: "MyPrivateCuePayPassword!",
      nowMs: t0 + 3000,
    });
    expect(loggedIn.pending).toBe(false);
    expect(loggedIn.isOwner).toBe(false);
    expect(loggedIn.account.id).toBe(clubA.id);
    expect(assertAccountCanAccessClubDashboard(loggedIn.account).clubId).toBe(clubA.clubId);

    const initialSnapA = await getDashboardSnapshot(clubA.clubId!);
    expect(initialSnapA.config.esewaQrImage).toBeNull();
    expect(initialSnapA.config.khaltiQrImage).toBeNull();
    expect(initialSnapA.config.bankQrImage).toBeNull();

    process.env.NEXT_PUBLIC_BASE_URL = "https://cuepay-bfc40.web.app";
    await updateVaultSettings(clubA.clubId!, {
      clubName: "Alpha Snooker",
      activeTableCount: 8,
      ratePerMinutePaisa: 600,
      esewaQrImage: "data:image/png;base64,ESEWAQR",
      bankQrImage: "data:image/png;base64,BANKQR",
    });

    const snapA = await getDashboardSnapshot(clubA.clubId!);
    const snapB = await getDashboardSnapshot(clubB.clubId!);
    expect(snapA.config.clubName).toBe("Alpha Snooker");
    expect(snapA.tables.length).toBe(8);
    expect(snapA.tables[7].qrFullUrl).toBe("https://cuepay-bfc40.web.app/play/alpha-snooker/table-8");
    expect(snapA.config.esewaQrImage).toBe("data:image/png;base64,ESEWAQR");
    expect(snapA.config.khaltiQrImage).toBeNull();
    expect(snapA.config.bankQrImage).toBe("data:image/png;base64,BANKQR");
    expect(snapB.tables.length).toBe(5);
    expect(snapB.config.esewaQrImage).toBeNull();

    const lockEvents: HouseRealtimeEvent[] = [];
    const onLockEvt = (evt: HouseRealtimeEvent) => lockEvents.push(evt);
    realtimeBus.on(`club:${clubA.clubId!}`, onLockEvt);
    const locked = (await manageAccountSubscription({
      accountId: clubA.id,
      action: "suspend",
      ownerEmail: "hridayaadhikari700@gmail.com",
      serverNow: new Date(t0 + 4000),
    }))!;
    realtimeBus.off(`club:${clubA.clubId!}`, onLockEvt);

    expect(locked.status).toBe("suspended");
    expect(locked.sessionVersion).toBeGreaterThan(clubA.sessionVersion);
    expect(lockEvents.some((e) => e.type === "account_locked")).toBe(true);
    expect(() => assertAccountCanAccessClubDashboard(locked)).toThrow(AuthError);
    await expect(
      loginManagerWithPassword({
        email: "alpha.club@gmail.com",
        password: "MyPrivateCuePayPassword!",
        nowMs: t0 + 5000,
      })
    ).rejects.toThrow(AuthError);
    expect(typeof isFirebaseConfigured()).toBe("boolean");
  });

  it("AC-3: Authoritative startedAtMs clock sync, Anti-Fraud End-Game Approval, Stage-2 Trial Expiry -> Paid Verification", async () => {
    const club = await registerClubByEmail({
      email: "royal.club@gmail.com",
      password: "RoyalClubPassword1!",
    });
    const otherClub = await registerClubByEmail({
      email: "other.club@gmail.com",
      password: "OtherClubPassword1!",
    });

    const approveTok = createSignedEmailActionToken(club.id, "approve");
    const renewTok = createSignedEmailActionToken(club.id, "extend_1m");
    const lockTok = createSignedEmailActionToken(club.id, "suspend");
    expect(verifySignedEmailActionToken(approveTok)).toEqual({ accountId: club.id, action: "approve" });
    expect(verifySignedEmailActionToken(renewTok)).toEqual({ accountId: club.id, action: "extend_1m" });
    expect(verifySignedEmailActionToken(lockTok)).toEqual({ accountId: club.id, action: "suspend" });
    expect(verifySignedEmailActionToken(`${approveTok}bad`)).toBeNull();

    const t0 = new Date("2026-12-25T10:00:00.123Z");
    await manageAccountSubscription({
      accountId: club.id,
      action: "approve",
      ownerEmail: "hridayaadhikari700@gmail.com",
      serverNow: t0,
    });

    await updateVaultSettings(club.clubId!, {
      clubName: "Royal Snooker",
      khaltiQrImage: "data:image/png;base64,ROYALKHALTIQR",
    });

    const events: HouseRealtimeEvent[] = [];
    const listener = (evt: HouseRealtimeEvent) => events.push(evt);
    realtimeBus.on(`club:${club.clubId!}`, listener);

    const started = await startTableSession({
      clubId: club.clubId!,
      tableId: "table-1",
      playerCount: 2,
      serverNow: t0,
    });
    expect(started.table.status).toBe("active");
    expect(started.session.startedAtMs).toBe(t0.getTime());
    expect(events.some((e) => e.type === "table_started")).toBe(true);

    // Authoritative startedAtMs exposed in both dashboard snapshot and live player session
    const snapLive = await getDashboardSnapshot(club.clubId!, new Date(t0.getTime() + 5_000));
    expect(snapLive.tables[0].activeSession?.startedAtMs).toBe(t0.getTime());

    await updateSessionPlayerCount(club.clubId!, started.session.id, 4);

    await expect(
      endTableSession({
        sessionId: started.session.id,
        staffClubId: null,
        serverNow: new Date(t0.getTime() + 5 * 60_000),
      })
    ).rejects.toThrow(HouseEngineError);

    const tReq = new Date(t0.getTime() + 6 * 60_000);
    const reqRes = await requestEndTableSession({
      sessionId: started.session.id,
      serverNow: tReq,
    });
    expect(reqRes.session.status).toBe("active");
    expect(reqRes.session.endedAt).toBeNull();
    expect(reqRes.session.endRequestedAt).toBe(tReq.toISOString());
    expect(events.some((e) => e.type === "end_game_requested")).toBe(true);

    const dismissed = await dismissEndGameRequest({
      sessionId: started.session.id,
      staffClubId: club.clubId!,
    });
    expect(dismissed.session.status).toBe("active");
    expect(dismissed.session.endRequestedAt).toBeNull();

    const tEnd = new Date(t0.getTime() + 10 * 60_000);
    await requestEndTableSession({ sessionId: started.session.id, serverNow: tEnd });
    const ended = await endTableSession({
      sessionId: started.session.id,
      staffClubId: club.clubId!,
      serverNow: tEnd,
    });
    realtimeBus.off(`club:${club.clubId!}`, listener);

    expect(ended.session.status).toBe("awaiting_payment");
    expect(ended.session.finalAmountPaisa).toBe(5000);

    const playerView = (await getLivePlayerSession(started.session.id, tEnd))!;
    expect(playerView.session.startedAtMs).toBe(t0.getTime());
    expect(playerView.paymentQrs.khaltiQrImage).toBe("data:image/png;base64,ROYALKHALTIQR");
    expect(playerView.paymentQrs.esewaQrImage).toBeNull();
    expect(playerView.paymentQrs.bankQrImage).toBeNull();

    const afterTrial = t0.getTime() + TRIAL_DURATION_MS + 60_000;
    const expired = (await getAccountById(club.id, afterTrial))!;
    expect(expired.isExpired).toBe(true);
    await expect(
      loginManagerWithPassword({
        email: "royal.club@gmail.com",
        password: "RoyalClubPassword1!",
        nowMs: afterTrial,
      })
    ).rejects.toThrow(AuthError);

    await expect(
      settleTablePayment({
        sessionId: started.session.id,
        clubId: otherClub.clubId!,
        method: "cash",
      })
    ).rejects.toThrow(HouseEngineError);

    const renewed = (await manageAccountSubscription({
      accountId: club.id,
      action: "extend_3m",
      ownerEmail: "hridayaadhikari700@gmail.com",
      serverNow: new Date(afterTrial),
    }))!;
    expect(renewed.isExpired).toBe(false);
    expect(renewed.subscriptionTier).toBe("paid");
    expect(renewed.daysRemaining).toBe(90);

    const settled = await settleTablePayment({
      sessionId: started.session.id,
      clubId: club.clubId!,
      method: "khalti",
      settledBy: { id: renewed.id, fullName: renewed.fullName, role: renewed.role },
      serverNow: new Date(tEnd.getTime() + 60_000),
    });
    expect(settled.session.status).toBe("paid");
    expect(settled.table.status).toBe("available");

    await updateClubThemeMode(club.clubId!, "gray");
    expect((await getDashboardSnapshot(club.clubId!)).config.theme).toBe("gray");
    await updateClubThemeMode(club.clubId!, "light");
    expect((await getDashboardSnapshot(club.clubId!)).config.theme).toBe("light");
  });

  it("AC-4: Serverless / Netlify safety — routes to Cloud Firestore and never creates /var/task/.cuepay-data", () => {
    const prevNetlify = process.env.NETLIFY;
    const prevSqlitePath = process.env.CUEPAY_SQLITE_PATH;
    try {
      delete process.env.CUEPAY_SQLITE_PATH;
      process.env.NETLIFY = "true";
      expect(() => getSqliteDbPath()).toThrow(/serverless|production/i);
      (globalThis as unknown as { __cuepayForceSqliteInMemory?: boolean }).__cuepayForceSqliteInMemory = false;
      expect(isUsingFirestorePrimary()).toBe(true);
    } finally {
      if (prevNetlify === undefined) delete process.env.NETLIFY;
      else process.env.NETLIFY = prevNetlify;
      if (prevSqlitePath === undefined) delete process.env.CUEPAY_SQLITE_PATH;
      else process.env.CUEPAY_SQLITE_PATH = prevSqlitePath;
    }
  });

  it("AC-5: End-to-End Forgot Password (OTP reset) and Authenticated Change Password (preserves session)", async () => {
    const t0 = new Date("2026-12-26T10:00:00.000Z").getTime();
    const mgr = await registerClubByEmail({
      email: "reset.test@gmail.com",
      password: "InitialPassword1!",
    });

    // Forgot Password works even while pending_verification (before approval)
    const otp1 = await issueLoginOtp({
      email: "reset.test@gmail.com",
      scope: "manager",
      forPasswordReset: true,
      nowMs: t0,
    });
    expect(otp1.code).toMatch(/^\d{6}$/);

    const afterReset = await resetManagerPasswordWithOtp({
      email: "reset.test@gmail.com",
      code: otp1.code,
      newPassword: "ResetPassword2!",
      nowMs: t0 + 1000,
    });
    expect(afterReset.id).toBe(mgr.id);

    // Old password rejected, reset password accepted
    await expect(
      loginManagerWithPassword({ email: "reset.test@gmail.com", password: "InitialPassword1!", nowMs: t0 + 2000 })
    ).rejects.toThrow(AuthError);

    // Approve account so manager can log in and change password while authenticated
    await manageAccountSubscription({
      accountId: mgr.id,
      action: "approve",
      ownerEmail: "hridayaadhikari700@gmail.com",
      serverNow: new Date(t0 + 3000),
    });

    const signedIn = await loginManagerWithPassword({
      email: "reset.test@gmail.com",
      password: "ResetPassword2!",
      nowMs: t0 + 4000,
    });
    expect(signedIn.pending).toBe(false);
    const versionBeforeChange = signedIn.account.sessionVersion;

    // Wrong current password rejected
    await expect(
      changeAuthenticatedPassword({
        accountId: mgr.id,
        currentPassword: "WrongPassword!",
        newPassword: "ChangedPassword3!",
        nowMs: t0 + 5000,
      })
    ).rejects.toThrow(AuthError);

    // Valid Change Password updates hash and keeps sessionVersion intact (no forced logout)
    const afterChange = await changeAuthenticatedPassword({
      accountId: mgr.id,
      currentPassword: "ResetPassword2!",
      newPassword: "ChangedPassword3!",
      nowMs: t0 + 6000,
    });
    expect(afterChange.sessionVersion).toBe(versionBeforeChange);

    // Verify login works with the newly changed password and rejects previous password
    await expect(
      loginManagerWithPassword({ email: "reset.test@gmail.com", password: "ResetPassword2!", nowMs: t0 + 7000 })
    ).rejects.toThrow(AuthError);
    const finalLogin = await loginManagerWithPassword({
      email: "reset.test@gmail.com",
      password: "ChangedPassword3!",
      nowMs: t0 + 8000,
    });
    expect(finalLogin.account.id).toBe(mgr.id);
  });
});
