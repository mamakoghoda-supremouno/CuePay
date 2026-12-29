"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Send,
  ShieldCheck,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { InstallCuePayButton } from "@/components/pwa-provider";
import { ThemeSwitcher } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { isFirebaseConfigured, subscribeApprovedClub } from "@/lib/firebase";
import { formatNepalDate } from "@/lib/money";
import { isValidEmailAddress } from "@/lib/validators";
import type { HouseAccount, SubscriptionTier } from "@/lib/types";

const REMEMBERED_EMAIL_KEY = "cuepay_remembered_email";

type BlockedNotice = {
  status: "pending" | "expired" | "suspended";
  clubName?: string;
  email: string;
  subscriptionTier?: SubscriptionTier;
  subscriptionExpiresAt?: string | null;
  sessionTerminated?: boolean;
};

export function AccountGate({
  clubName,
  account,
  lockReason,
  forcedLockoutNotice,
  onClearForcedLockout,
  onRefresh,
}: {
  clubName: string;
  account: HouseAccount | null;
  lockReason: "unauthenticated" | "pending" | "suspended" | "expired" | null;
  forcedLockoutNotice?: { email: string; clubName: string } | null;
  onClearForcedLockout?: () => void;
  onRefresh: () => Promise<void> | void;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"signin" | "signup">("signin");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Sign In fields
  const [signInEmail, setSignInEmail] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [showSignInPw, setShowSignInPw] = useState(false);

  // Sign Up fields
  const [signUpEmail, setSignUpEmail] = useState("");
  const [signUpPassword, setSignUpPassword] = useState("");
  const [showSignUpPw, setShowSignUpPw] = useState(false);

  // Self-service password reset modal
  const [resetOpen, setResetOpen] = useState(false);
  const [resetStep, setResetStep] = useState<"email" | "verify" | "done">("email");
  const [resetEmail, setResetEmail] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [resetNewPassword, setResetNewPassword] = useState("");
  const [resetConfirmPassword, setResetConfirmPassword] = useState("");
  const [showResetNewPw, setShowResetNewPw] = useState(false);
  const [showResetConfirmPw, setShowResetConfirmPw] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetErr, setResetErr] = useState<string | null>(null);
  const [resetInfo, setResetInfo] = useState<string | null>(null);

  // Local blocked / pending override state
  const [blockedNotice, setBlockedNotice] = useState<BlockedNotice | null>(null);

  // Paid renewal request state
  const [requestingRenewal, setRequestingRenewal] = useState(false);
  const [renewalMsg, setRenewalMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Load last successfully logged-in email ONCE on initial mount only.
  // Never refill when the user edits or clears the input to "".
  useEffect(() => {
    try {
      const saved = localStorage.getItem(REMEMBERED_EMAIL_KEY);
      if (saved) {
        setSignInEmail((current) => current || saved);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  function rememberEmail(email: string) {
    try {
      localStorage.setItem(REMEMBERED_EMAIL_KEY, email);
    } catch {
      // ignore
    }
  }

  const activeBlocked: BlockedNotice | null = forcedLockoutNotice
    ? {
        status: "suspended",
        clubName: forcedLockoutNotice.clubName,
        email: forcedLockoutNotice.email,
        sessionTerminated: true,
      }
    : account && (lockReason === "pending" || lockReason === "expired" || lockReason === "suspended")
    ? {
        status: lockReason,
        clubName: account.clubName || clubName,
        email: account.email || "",
        subscriptionTier: account.subscriptionTier,
        subscriptionExpiresAt: account.subscriptionExpiresAt,
      }
    : blockedNotice;

  // Listen via Firestore + light polling while on Verification Pending so approval auto-redirects into CuePay
  const pendingEmail = activeBlocked?.status === "pending" ? activeBlocked.email : "";
  useEffect(() => {
    if (!pendingEmail) return;

    const pollId = setInterval(() => {
      void onRefresh();
    }, 4000);

    let unsub: (() => void) | null = null;
    if (isFirebaseConfigured()) {
      unsub = subscribeApprovedClub(pendingEmail, (doc) => {
        if (doc && doc.status === "active") {
          void onRefresh();
        }
      });
    }

    return () => {
      clearInterval(pollId);
      unsub?.();
    };
  }, [pendingEmail, onRefresh]);

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBlockedNotice(null);
    setRenewalMsg(null);

    const cleanEmail = signInEmail.trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      setError("Please enter a valid Gmail or email address.");
      return;
    }
    if (!signInPassword) {
      setError("Please enter your password.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/accounts/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, password: signInPassword }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (
          json.accountStatus === "pending" ||
          json.accountStatus === "pending_verification" ||
          json.accountStatus === "expired" ||
          json.accountStatus === "suspended"
        ) {
          setBlockedNotice({
            status:
              json.accountStatus === "pending_verification"
                ? "pending"
                : json.accountStatus,
            clubName: json.clubName,
            email: json.email || cleanEmail,
            subscriptionTier: json.subscriptionTier,
            subscriptionExpiresAt: json.subscriptionExpiresAt || null,
          });
          return;
        }
        setError(json.error || "Incorrect email or password.");
        return;
      }

      rememberEmail(cleanEmail);

      // Owner logs in directly via unified form -> redirect straight to Master / Owner Panel
      if (json.isOwner) {
        router.push("/owner");
        return;
      }

      if (json.pending) {
        setBlockedNotice({
          status: "pending",
          email: cleanEmail,
          clubName: json.account?.clubName,
        });
        await onRefresh();
        return;
      }

      await onRefresh();
    } catch {
      setError("Network error while signing in. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSignUp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBlockedNotice(null);

    const cleanEmail = signUpEmail.trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      setError("Please enter a valid Gmail or email address.");
      return;
    }
    if (signUpPassword.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/accounts/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, password: signUpPassword }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not create account.");
        return;
      }

      rememberEmail(cleanEmail);
      setSignInEmail(cleanEmail);
      setBlockedNotice({
        status: "pending",
        email: cleanEmail,
      });
      await onRefresh();
    } catch {
      setError("Network error while creating your account. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestRenewal(targetEmail?: string) {
    setRequestingRenewal(true);
    setRenewalMsg(null);
    try {
      const res = await fetch("/api/accounts/request-renewal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(targetEmail ? { email: targetEmail } : {}),
      });
      const json = await res.json();
      if (!res.ok) {
        setRenewalMsg({ type: "err", text: json.error || "Could not send verification request." });
        return;
      }
      setRenewalMsg({
        type: "ok",
        text: "Paid verification request sent! Once confirmed, your subscription activates automatically.",
      });
    } catch {
      setRenewalMsg({ type: "err", text: "Network error sending verification request." });
    } finally {
      setRequestingRenewal(false);
    }
  }

  async function handleSignOut() {
    setLoading(true);
    try {
      await fetch("/api/accounts/logout", { method: "POST" });
      setBlockedNotice(null);
      onClearForcedLockout?.();
      setSignInPassword("");
      setSignUpPassword("");
      await onRefresh();
    } finally {
      setLoading(false);
    }
  }

  async function handleSendResetCode(e?: React.FormEvent) {
    e?.preventDefault();
    setResetErr(null);
    setResetInfo(null);
    const cleanEmail = resetEmail.trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      setResetErr("Please enter a valid email address.");
      return;
    }
    setResetBusy(true);
    try {
      const res = await fetch("/api/accounts/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, scope: "manager" }),
      });
      const json = await res.json();
      if (!res.ok) {
        setResetErr(json.error || "Could not send reset code.");
        return;
      }
      setResetStep("verify");
      setResetInfo(`6-digit reset code sent to ${cleanEmail}. Check your inbox (or Spam folder).`);
    } catch {
      setResetErr("Network error sending reset code. Please check your connection and try again.");
    } finally {
      setResetBusy(false);
    }
  }

  async function handleCompleteReset(e: React.FormEvent) {
    e.preventDefault();
    setResetErr(null);
    setResetInfo(null);
    const cleanEmail = resetEmail.trim().toLowerCase();
    if (resetCode.trim().length !== 6) {
      setResetErr("Please enter the exact 6-digit code from your email.");
      return;
    }
    if (resetNewPassword.length < 8) {
      setResetErr("New password must be at least 8 characters long.");
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setResetErr("New password and confirmation do not match.");
      return;
    }
    setResetBusy(true);
    try {
      const res = await fetch("/api/accounts/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          code: resetCode.trim(),
          newPassword: resetNewPassword,
          confirmPassword: resetConfirmPassword,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setResetErr(json.error || "Could not reset password.");
        return;
      }
      rememberEmail(cleanEmail);
      setSignInEmail(cleanEmail);
      setSignInPassword("");
      setResetStep("done");
      setResetInfo(
        json.message ||
          "Password updated! You can now sign in with your new password."
      );
      if (json.signedIn) {
        await onRefresh();
      }
    } catch {
      setResetErr("Network error resetting password. Please try again.");
    } finally {
      setResetBusy(false);
    }
  }

  const topRightControls = (
    <div className="fixed top-4 right-4 z-40 flex items-center gap-2">
      <InstallCuePayButton />
      <ThemeSwitcher compact />
    </div>
  );

  // VERIFICATION PENDING / EXPIRED / LOCKED VIEW
  if (activeBlocked) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-4">
        {topRightControls}

        <div className="w-full max-w-md space-y-6">
          <div className="flex flex-col items-center text-center">
            <BrandLogo href="/" subtitle="All-purpose app for snooker and pool houses" />
          </div>

          <Card
            className={`shadow-2xl ${
              activeBlocked.status === "pending"
                ? "border-amber-500/40"
                : "border-rose-500/40"
            }`}
          >
            <CardContent className="p-7 space-y-5 text-center">
              <div
                className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border ${
                  activeBlocked.status === "pending"
                    ? "bg-amber-500/15 text-amber-300 border-amber-500/35"
                    : "bg-rose-500/15 text-rose-300 border-rose-500/35"
                }`}
              >
                {activeBlocked.status === "pending" ? (
                  <Clock className="h-7 w-7 animate-pulse" />
                ) : activeBlocked.status === "expired" ? (
                  <AlertTriangle className="h-7 w-7" />
                ) : (
                  <Lock className="h-7 w-7" />
                )}
              </div>

              <div className="space-y-2">
                <h1 className="text-xl font-bold text-white">
                  {activeBlocked.status === "pending"
                    ? "Verification Pending"
                    : activeBlocked.status === "expired"
                    ? "Subscribe to Continue"
                    : "Account Locked"}
                </h1>
                <p className="text-sm text-slate-400 leading-relaxed">
                  {activeBlocked.status === "pending"
                    ? "Your account is registered and awaiting owner approval. Once verified, you will be automatically taken into CuePay (or you can sign in with your email and password)."
                    : activeBlocked.status === "expired"
                    ? "Your access period has ended. Request paid verification below to continue — any already-running table session continues uninterrupted."
                    : activeBlocked.sessionTerminated
                    ? "Your account has been locked and your active session was signed out."
                    : "This account is currently locked."}
                </p>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 text-xs space-y-1.5 text-left">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Email</span>
                  <span className="font-mono text-emerald-300 truncate">{activeBlocked.email || "—"}</span>
                </div>
                {activeBlocked.subscriptionExpiresAt && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-400">
                      {activeBlocked.subscriptionTier === "trial" ? "Trial Ended" : "Expired On"}
                    </span>
                    <span className="font-medium text-rose-300">
                      {formatNepalDate(activeBlocked.subscriptionExpiresAt)}
                    </span>
                  </div>
                )}
              </div>

              {activeBlocked.status === "pending" && (
                <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-medium text-emerald-300">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
                  Listening for approval automatically...
                </div>
              )}

              {renewalMsg && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium flex items-start gap-2 text-left ${
                    renewalMsg.type === "ok"
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                      : "border-rose-500/35 bg-rose-500/10 text-rose-300"
                  }`}
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{renewalMsg.text}</span>
                </div>
              )}

              {activeBlocked.status === "expired" && (
                <Button
                  className="w-full h-11"
                  variant="warning"
                  disabled={requestingRenewal}
                  onClick={() => handleRequestRenewal(activeBlocked.email)}
                >
                  <Send className="h-4 w-4" />
                  {requestingRenewal
                    ? "Sending Request..."
                    : "Request Renewal / Paid Verification"}
                </Button>
              )}

              <div className="pt-1">
                {account ? (
                  <Button variant="secondary" className="w-full" disabled={loading} onClick={handleSignOut}>
                    <LogOut className="h-4 w-4" /> Sign Out / Switch Account
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    className="w-full"
                    onClick={() => {
                      setBlockedNotice(null);
                      onClearForcedLockout?.();
                      setTab("signin");
                    }}
                  >
                    <ArrowLeft className="h-4 w-4" /> Back to Sign In
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // SINGLE UNIFIED PUBLIC AUTH PAGE (Sign In / Sign Up)
  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 py-12">
      {topRightControls}

      <div className="w-full max-w-sm space-y-7">
        <div className="flex flex-col items-center text-center space-y-2">
          <BrandLogo href="/" subtitle="All-purpose app for snooker and pool houses" />
        </div>

        <Card className="border-slate-800/80 shadow-md rounded-2xl overflow-hidden">
          <CardContent className="p-6 sm:p-7 space-y-6">
            {/* Two Tabs Only: Sign In / Sign Up */}
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/75 p-1 border border-slate-800/80">
              <button
                type="button"
                onClick={() => {
                  setTab("signin");
                  setError(null);
                  setInfo(null);
                }}
                className={`rounded-lg py-2 text-sm font-semibold transition-colors ${
                  tab === "signin"
                    ? "bg-emerald-500 text-slate-950 shadow-sm"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("signup");
                  setError(null);
                  setInfo(null);
                }}
                className={`rounded-lg py-2 text-sm font-semibold transition-colors ${
                  tab === "signup"
                    ? "bg-emerald-500 text-slate-950 shadow-sm"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Sign Up
              </button>
            </div>

            <div className="space-y-1 text-center">
              <h1 className="text-xl font-bold tracking-tight text-white">
                {tab === "signin" ? "Welcome back" : "Create your account"}
              </h1>
              <p className="text-xs text-slate-400">
                {tab === "signin"
                  ? "Sign in with your email and password to stay logged in on this device."
                  : "Register with your Gmail and a private password to get started."}
              </p>
            </div>

            {error && (
              <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-300">
                {error}
              </div>
            )}

            {info && (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-medium text-emerald-300 flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{info}</span>
              </div>
            )}

            {tab === "signin" ? (
              <form onSubmit={handleSignIn} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="signInEmail">Email (Gmail)</Label>
                  <Input
                    id="signInEmail"
                    name="email"
                    type="email"
                    autoComplete="email"
                    autoFocus
                    required
                    value={signInEmail}
                    onChange={(e) => setSignInEmail(e.target.value)}
                    placeholder="you@gmail.com"
                    className="h-11 select-text"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="signInPassword" className="mb-0">
                      Password
                    </Label>
                    <button
                      type="button"
                      onClick={() => {
                        setResetEmail(signInEmail);
                        setResetStep("email");
                        setResetCode("");
                        setResetNewPassword("");
                        setResetConfirmPassword("");
                        setShowResetNewPw(false);
                        setShowResetConfirmPw(false);
                        setResetErr(null);
                        setResetInfo(null);
                        setResetOpen(true);
                      }}
                      className="text-[11px] font-medium text-emerald-400 hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <Input
                      id="signInPassword"
                      name="password"
                      type={showSignInPw ? "text" : "password"}
                      autoComplete="current-password"
                      required
                      value={signInPassword}
                      onChange={(e) => setSignInPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="h-11 pr-10 select-text"
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setShowSignInPw((v) => !v)}
                      aria-label={showSignInPw ? "Hide password" : "Show password"}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition-colors"
                    >
                      {showSignInPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <Button type="submit" size="lg" className="w-full h-11 font-semibold" disabled={loading}>
                  {loading ? "Signing in..." : "Sign In"}
                </Button>
              </form>
            ) : (
              <form onSubmit={handleSignUp} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="signUpEmail">Email (Gmail)</Label>
                  <Input
                    id="signUpEmail"
                    name="email"
                    type="email"
                    autoComplete="email"
                    autoFocus
                    required
                    value={signUpEmail}
                    onChange={(e) => setSignUpEmail(e.target.value)}
                    placeholder="you@gmail.com"
                    className="h-11 select-text"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="signUpPassword">Private Password</Label>
                  <div className="relative">
                    <Input
                      id="signUpPassword"
                      name="new-password"
                      type={showSignUpPw ? "text" : "password"}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={signUpPassword}
                      onChange={(e) => setSignUpPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className="h-11 pr-10 select-text"
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setShowSignUpPw((v) => !v)}
                      aria-label={showSignUpPw ? "Hide password" : "Show password"}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition-colors"
                    >
                      {showSignUpPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Encrypted privately — customize your club name, tables, and payment QRs right from your dashboard after approval.
                  </p>
                </div>

                <Button type="submit" size="lg" className="w-full h-11 font-semibold" disabled={loading}>
                  {loading ? "Creating account..." : "Sign Up"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        <p className="text-center text-[11px] text-slate-500">
          Players do not sign in — simply scan any table QR code.
        </p>
      </div>

      {/* Password Reset Modal (Manual Close Only via ×) */}
      <Modal
        open={resetOpen}
        onClose={() => !resetBusy && setResetOpen(false)}
        title="Reset Password"
        description={
          resetStep === "email"
            ? "We will send a 6-digit verification code to your registered email."
            : resetStep === "verify"
            ? `Enter the 6-digit code sent to ${resetEmail.trim().toLowerCase()} and choose your new password.`
            : "Your private password has been updated."
        }
        className="max-w-sm"
      >
        <div className="space-y-4">
          {resetErr && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs font-medium text-rose-300">
              {resetErr}
            </div>
          )}

          {resetInfo && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2.5 text-xs font-medium text-emerald-300 flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{resetInfo}</span>
            </div>
          )}

          {resetStep === "email" ? (
            <form onSubmit={handleSendResetCode} className="space-y-4">
              <div>
                <Label htmlFor="resetEmailInput">Registered Email</Label>
                <Input
                  id="resetEmailInput"
                  name="reset-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="you@gmail.com"
                  className="select-text"
                />
              </div>
              <Button type="submit" className="w-full" disabled={resetBusy}>
                {resetBusy ? "Sending Code..." : "Send Reset Code"}
              </Button>
            </form>
          ) : resetStep === "verify" ? (
            <form onSubmit={handleCompleteReset} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <Label htmlFor="resetCodeInput" className="mb-0">
                    6-Digit Code
                  </Label>
                  <button
                    type="button"
                    disabled={resetBusy}
                    onClick={() => handleSendResetCode()}
                    className="text-[11px] font-medium text-emerald-400 hover:underline disabled:opacity-50"
                  >
                    Resend code
                  </button>
                </div>
                <Input
                  id="resetCodeInput"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="000000"
                  className="text-center font-mono text-lg tracking-[0.35em] select-text"
                />
              </div>
              <div>
                <Label htmlFor="resetNewPwInput">New Password</Label>
                <div className="relative">
                  <Input
                    id="resetNewPwInput"
                    name="new-password"
                    type={showResetNewPw ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="pr-10 select-text"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowResetNewPw((v) => !v)}
                    aria-label={showResetNewPw ? "Hide new password" : "Show new password"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  >
                    {showResetNewPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <div>
                <Label htmlFor="resetConfirmPwInput">Confirm New Password</Label>
                <div className="relative">
                  <Input
                    id="resetConfirmPwInput"
                    name="confirm-new-password"
                    type={showResetConfirmPw ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={resetConfirmPassword}
                    onChange={(e) => setResetConfirmPassword(e.target.value)}
                    placeholder="Re-enter your new password"
                    className="pr-10 select-text"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowResetConfirmPw((v) => !v)}
                    aria-label={showResetConfirmPw ? "Hide confirm password" : "Show confirm password"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  >
                    {showResetConfirmPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <Button type="submit" className="w-full" disabled={resetBusy || resetCode.length !== 6}>
                <ShieldCheck className="h-4 w-4" />
                {resetBusy ? "Updating..." : "Update Password"}
              </Button>
            </form>
          ) : (
            <div className="space-y-3">
              <Button
                type="button"
                className="w-full"
                onClick={() => {
                  setResetOpen(false);
                  setTab("signin");
                  setInfo("Password updated! Sign in with your new password.");
                }}
              >
                Back to Sign In
              </Button>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
