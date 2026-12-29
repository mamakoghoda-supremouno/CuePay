export type TableLiveStatus = "available" | "active" | "awaiting_payment";
export type TableMode = "snooker" | "pool";
export type TableBillingType = "minute" | "frame";
export type SessionLiveStatus = "active" | "awaiting_payment" | "paid";
export type SettlementMethod = "khalti" | "esewa" | "bank_qr" | "qr" | "cash" | "credit" | "split";
export type PaidNowMethod = "cash" | "esewa" | "khalti" | "bank_qr";
export type CreditEntryType = "credit_bill" | "payment";
export type CreditRepaymentMethod = "cash" | "esewa" | "khalti" | "bank_qr";
export type ExpensePeriod = "today" | "week" | "month";
export type ThemeMode = "dark" | "gray" | "light";
export type AccountRole = "platform_owner" | "manager" | "waiter";
export type AccountStatus = "pending" | "pending_verification" | "active" | "suspended";
export type SubscriptionTier = "none" | "trial" | "paid";
export type OtpPurpose = "manager_login" | "owner_login";

export interface MenuBillItem {
  id: string;
  name: string;
  qty: number;
  /** Unit price in integer paisa (100 paisa = Rs. 1) */
  ratePaisa: number;
  /** Auto-calculated qty * ratePaisa in integer paisa */
  amountPaisa: number;
}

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
  /** Default Pool table rate in paisa per frame (e.g. 5000 = Rs. 50/frame). */
  ratePerFramePaisa: number;
  theme: ThemeMode;
  updatedAt: string;
}

export interface SnookerTable {
  id: string;
  clubId: string;
  tableNumber: number;
  tableCode: string;
  name: string;
  mode: TableMode;
  status: TableLiveStatus;
  isVisible: boolean;
  customRatePerMinutePaisa: number | null;
  customRatePerFramePaisa: number | null;
  customQrImage: string | null;
  updatedAt: string;
}

export interface TableSession {
  id: string;
  clubId: string;
  tableId: string;
  sessionTokenHash: string;
  status: SessionLiveStatus;
  mode: TableMode;
  /** Active billing mode driven by which rate box was filled ("minute" = live timer, "frame" = frame counter) */
  billingType: TableBillingType;
  sessionNumber: number;
  playerCount: number;
  ratePerMinutePaisa: number;
  ratePerFramePaisa: number;
  framesPlayed: number;
  menuItems: MenuBillItem[];
  menuSubtotalPaisa: number;
  playFeePaisa: number | null;
  startedAt: string;
  /** Authoritative UTC server epoch milliseconds when the session started */
  startedAtMs: number;
  endRequestedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  finalAmountPaisa: number | null;
  paymentMethod: SettlementMethod | null;
  paidNowPaisa?: number | null;
  paidNowMethod?: PaidNowMethod | null;
  creditAmountPaisa?: number | null;
  settledByAccountId: string | null;
  settledByName: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LiveTableCardData extends SnookerTable {
  billingType: TableBillingType;
  effectiveRatePerMinutePaisa: number;
  effectiveHourlyRatePaisa: number;
  effectiveRatePerFramePaisa: number;
  qrPath: string;
  qrFullUrl: string;
  activeSession: {
    id: string;
    status: SessionLiveStatus;
    mode: TableMode;
    billingType: TableBillingType;
    sessionNumber: number;
    playerCount: number;
    ratePerMinutePaisa: number;
    ratePerFramePaisa: number;
    framesPlayed: number;
    menuItems: MenuBillItem[];
    menuSubtotalPaisa: number;
    playCostPaisa: number;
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
  mode: TableMode;
  billingType: TableBillingType;
  sessionNumber: number;
  playerCount: number;
  framesPlayed: number;
  menuItems: MenuBillItem[];
  menuSubtotalPaisa: number;
  playFeePaisa: number;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  finalAmountPaisa: number;
  paymentMethod: SettlementMethod;
  paidNowPaisa?: number | null;
  paidNowMethod?: PaidNowMethod | null;
  creditAmountPaisa?: number | null;
  settledByName: string | null;
  paidAt: string;
}

export type PushDeviceType = "mobile" | "desktop";

export interface PushSubscriptionRecord {
  id: string;
  clubId: string;
  accountId: string;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  deviceType: PushDeviceType;
  userAgent: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreditCustomer {
  id: string;
  clubId: string;
  name: string;
  phone: string | null;
  totalCreditPaisa: number;
  totalPaidPaisa: number;
  balancePaisa: number;
  entryCount: number;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreditLedgerEntry {
  id: string;
  clubId: string;
  customerId: string;
  customerName: string;
  type: CreditEntryType;
  amountPaisa: number;
  previousBalancePaisa: number;
  balanceAfterPaisa: number;
  createdAt: string;
  recordedByName: string | null;
  authorizedBy: string | null;
  note: string | null;
  sessionId: string | null;
  sessionNumber: number | null;
  tableId: string | null;
  tableName: string | null;
  mode: TableMode | null;
  billingType: TableBillingType | null;
  durationSeconds: number | null;
  ratePerMinutePaisa: number | null;
  framesPlayed: number | null;
  ratePerFramePaisa: number | null;
  menuItems: MenuBillItem[];
  menuSubtotalPaisa: number;
  playFeePaisa: number;
  paymentMethod: CreditRepaymentMethod | null;
  /** Split payment breakdown fields when a bill is partially paid now and remainder put on credit */
  totalBillPaisa?: number | null;
  paidNowPaisa?: number | null;
  paidNowMethod?: PaidNowMethod | null;
}

export interface ClubExpense {
  id: string;
  clubId: string;
  category: string;
  item: string;
  amountPaisa: number;
  /** Nepal date string YYYY-MM-DD */
  expenseDate: string;
  recordedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PnlSummary {
  period: ExpensePeriod;
  fromDate: string;
  toDate: string;
  collectedCashPaisa: number;
  collectedQrPaisa: number;
  collectedRevenuePaisa: number;
  creditSalesBilledPaisa: number;
  totalRevenuePaisa: number;
  loggedExpensesPaisa: number;
  netProfitPaisa: number;
  settledSessionCount: number;
}
