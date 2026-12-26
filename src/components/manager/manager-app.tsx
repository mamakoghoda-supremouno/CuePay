"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AccountGate } from "@/components/manager/account-gate";
import { ManagerBoard } from "@/components/manager/manager-board";
import { isFirebaseConfigured, subscribeApprovedClub } from "@/lib/firebase";
import type { HouseAccount } from "@/lib/types";

interface MeResponse {
  account: HouseAccount | null;
  isOwner: boolean;
  canAccessDashboard: boolean;
  lockedOut?: boolean;
  lockedAccountEmail?: string | null;
  lockReason: "unauthenticated" | "pending" | "suspended" | "expired" | null;
  clubName: string;
}

export function ManagerApp() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [me, setMe] = useState<MeResponse | null>(null);
  const meRef = useRef<MeResponse | null>(null);
  meRef.current = me;
  const [forcedLockoutNotice, setForcedLockoutNotice] = useState<{
    email: string;
    clubName: string;
  } | null>(null);

  const checkStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/accounts/me", { cache: "no-store" });
      const json = (await res.json()) as MeResponse;
      if (json.isOwner) {
        // Strict privacy separation: Master/Owner panel is strictly at /owner only
        router.replace("/owner");
        return;
      }
      if (json.lockedOut) {
        setForcedLockoutNotice({
          email: json.lockedAccountEmail || "",
          clubName: json.clubName || "CuePay",
        });
      } else if (json.canAccessDashboard) {
        setForcedLockoutNotice(null);
      }
      setMe(json);
    } finally {
      setChecking(false);
    }
  }, [router]);

  const handleImmediateLockout = useCallback(
    async (email?: string | null, clubName?: string | null) => {
      const curr = meRef.current;
      setForcedLockoutNotice({
        email: email || curr?.account?.email || "",
        clubName: clubName || curr?.clubName || "CuePay",
      });
      setMe((prev) =>
        prev
          ? {
              ...prev,
              account: null,
              canAccessDashboard: false,
              lockedOut: true,
              lockReason: "suspended",
            }
          : prev
      );
      try {
        await fetch("/api/accounts/logout", { method: "POST" });
      } catch {
        // ignore network error
      }
      await checkStatus();
    },
    [checkStatus]
  );

  const handleBoardForceLockout = useCallback(() => {
    const curr = meRef.current;
    void handleImmediateLockout(curr?.account?.email, curr?.clubName);
  }, [handleImmediateLockout]);

  const handleClearForcedLockout = useCallback(() => {
    setForcedLockoutNotice(null);
  }, []);

  useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  // Real-time Cloud Firestore listener so Owner locking immediately kicks out active sessions
  useEffect(() => {
    const email = me?.account?.email;
    const clubName = me?.clubName;
    if (!me?.canAccessDashboard || !email || !isFirebaseConfigured()) return;

    const unsub = subscribeApprovedClub(email, (doc) => {
      if (!doc) return;
      if (doc.status === "suspended") {
        void handleImmediateLockout(email, clubName);
      }
    });

    return () => {
      unsub?.();
    };
  }, [me?.canAccessDashboard, me?.account?.email, me?.clubName, handleImmediateLockout]);

  if (checking || !me) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="h-9 w-9 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!me.canAccessDashboard || !me.account) {
    return (
      <AccountGate
        clubName={me.clubName}
        account={me.account}
        lockReason={forcedLockoutNotice ? "suspended" : me.lockReason}
        forcedLockoutNotice={forcedLockoutNotice}
        onClearForcedLockout={handleClearForcedLockout}
        onRefresh={checkStatus}
      />
    );
  }

  return (
    <ManagerBoard
      account={me.account}
      onLocked={checkStatus}
      onForceLockout={handleBoardForceLockout}
    />
  );
}
