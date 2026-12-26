export type TableLiveStatus = "available" | "active" | "awaiting_payment";
export type SessionLiveStatus = "active" | "awaiting_payment" | "paid";
export type SettlementMethod = "khalti" | "esewa" | "bank_qr" | "qr" | "cash";
export type ThemeMode = "dark" | "gray" | "light";
export type AccountRole = "platform_owner" | "manager" | "waiter";
export type AccountStatus = "pending" | "pending_verification" | "active" | "suspended";
export type SubscriptionTier = "none" | "trial" | "paid";
export type OtpPurpose = "manager_login" | "owner_login";

export interface HouseAccount {
  id: string;
  clubId: string | null;
  username: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  clubName: string | null;
  role: AccountRole;
  status: AccountStatus;
  subscriptionTier: SubscriptionTier;
  passwordSet: boolean;
  sessionVersion: number;
  approvedAt: string | null;
  approvedBy: string | null;
  subscriptionExpiresAt: string | null;
  isExpired: boolean;
  daysRemaining: number;
  hoursRemaining: number;
  createdAt: string;
  updatedAt: string;
}

export interface ClubPaymentQrs {
  esewaQrImage: string | null;
  khaltiQrImage: string | null;
  bankQrImage: string | null;
}

export interface HouseConfig extends ClubPaymentQrs {
  id: string;
  clubSlug: string;
  clubName: string;
  activeTableCount: number;
  /** Primary pay-as-you-go rate in paisa per minute (e.g. 500 = Rs. 5/min = Rs. 300/hr). NO minimum fee. */
  ratePerMinutePaisa: number;
  /** Derived hourly rate (ratePerMinutePaisa * 60) */
  hourlyRatePaisa: number;
  theme: ThemeMode;
  updatedAt: string;
}

export interface SnookerTable {
  id: string;
  clubId: string;
  tableNumber: number;
  tableCode: string;
  name: string;
  status: TableLiveStatus;
  isVisible: boolean;
  customRatePerMinutePaisa: number | null;
  customQrImage: string | null;
  updatedAt: string;
}

export interface TableSession {
  id: string;
  clubId: string;
  tableId: string;
  sessionTokenHash: string;
  status: SessionLiveStatus;
  playerCount: number;
  ratePerMinutePaisa: number;
  startedAt: string;
  /** Authoritative UTC server epoch milliseconds when the session started */
  startedAtMs: number;
  endRequestedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  finalAmountPaisa: number | null;
  paymentMethod: SettlementMethod | null;
  settledByAccountId: string | null;
  settledByName: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LiveTableCardData extends SnookerTable {
  effectiveRatePerMinutePaisa: number;
  effectiveHourlyRatePaisa: number;
  qrPath: string;
  qrFullUrl: string;
  activeSession: {
    id: string;
    status: SessionLiveStatus;
    playerCount: number;
    ratePerMinutePaisa: number;
    startedAt: string;
    startedAtMs: number;
    endRequestedAt: string | null;
    endedAt: string | null;
    durationSeconds: number;
    currentAmountPaisa: number;
    rawAmountPaisa: number;
  } | null;
}

export interface SettledBillRecord {
  id: string;
  tableId: string;
  tableNumber: number;
  tableName: string;
  playerCount: number;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  finalAmountPaisa: number;
  paymentMethod: SettlementMethod;
  settledByName: string | null;
  paidAt: string;
}
