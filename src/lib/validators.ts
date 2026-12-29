import { z } from "zod";

const BLOCKED_EMAIL_DOMAINS = new Set([
  "gamil.com",
  "gmial.com",
  "gmal.com",
  "gnail.com",
  "gmaill.com",
  "gmail.co",
  "gmail.con",
  "gmail.cm",
  "yaho.com",
  "yahoo.con",
  "hotmial.com",
  "outlok.com",
  "example.com",
  "test.com",
  "fake.com",
  "invalid.com",
  "localhost",
]);

const EMAIL_STRICT_REGEX =
  /^[a-z0-9](?:[a-z0-9._+-]*[a-z0-9])?@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/**
 * Strict email validation:
 * - Accepts valid Gmail & legitimate email addresses
 * - Rejects blank values, malformed addresses, consecutive dots, and common typos/fake domains
 */
export function isValidEmailAddress(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== "string") return false;
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized.length > 254) return false;
  const parts = normalized.split("@");
  if (parts.length !== 2) return false;
  const [localFull, domain] = parts;
  if (!localFull || !domain || BLOCKED_EMAIL_DOMAINS.has(domain)) return false;
  const baseLocal = localFull.split("+")[0];
  if (baseLocal.length < 2 || baseLocal.length > 64) return false;
  if (baseLocal.includes("..") || domain.includes("..")) return false;
  const tld = domain.split(".").pop() || "";
  if (tld.length < 2 || !/^[a-z]+$/.test(tld)) return false;
  return EMAIL_STRICT_REGEX.test(normalized);
}

/** Backwards-compatible alias */
export const isValidGmailAddress = isValidEmailAddress;

const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "A valid email address is required")
  .refine((val) => isValidEmailAddress(val), {
    message: "Please enter a valid Gmail or email address (typos or fake domains are not allowed)",
  });

/**
 * Manager Sign Up: Email (Gmail) + Private Password (club name optional, set later in Manager's Vault).
 */
export const accountRegisterSchema = z.object({
  email: emailField,
  password: z
    .string()
    .min(8, "Password must be at least 8 characters long")
    .max(128, "Password is too long"),
  clubName: z.string().trim().max(100).optional(),
  role: z.enum(["manager", "waiter"]).optional().default("manager"),
});

export const emailCheckSchema = z.object({
  email: emailField,
});

export const setupPasswordSchema = z.object({
  email: emailField,
  password: z
    .string()
    .min(8, "Password must be at least 8 characters long")
    .max(128, "Password is too long"),
});

export const passwordLoginSchema = z.object({
  email: emailField,
  password: z.string().min(1, "Please enter your password").max(128),
});

export const resetPasswordOtpSchema = z
  .object({
    email: emailField,
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "Please enter the exact 6-digit verification code from your email"),
    newPassword: z
      .string()
      .min(8, "New password must be at least 8 characters long")
      .max(128, "Password is too long"),
    confirmPassword: z.string().max(128).optional(),
  })
  .refine((d) => d.confirmPassword === undefined || d.newPassword === d.confirmPassword, {
    message: "New password and confirmation do not match",
    path: ["confirmPassword"],
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Please enter your current password").max(128),
    newPassword: z
      .string()
      .min(8, "New password must be at least 8 characters long")
      .max(128, "Password is too long"),
    confirmPassword: z.string().min(1, "Please confirm your new password").max(128),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: "New password and confirmation do not match",
    path: ["confirmPassword"],
  });

/**
 * Step 1 of OTP Authentication (Owner Panel & optional Manager Password Reset)
 */
export const otpRequestSchema = z.object({
  email: emailField,
  scope: z.enum(["manager", "owner"]).optional().default("owner"),
});

/**
 * Step 2 of OTP Authentication (Owner Panel)
 */
export const otpVerifySchema = z.object({
  email: emailField,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Please enter the exact 6-digit verification code from your email"),
  scope: z.enum(["manager", "owner"]).optional().default("owner"),
});

export const ownerAccountActionSchema = z
  .object({
    accountId: z.string().min(1),
    action: z.enum([
      "approve",
      "add_days",
      "extend_1m",
      "extend_3m",
      "extend_1y",
      "suspend",
      "activate",
      "delete",
    ]),
    days: z.number().int("Days must be a whole number").min(1, "Enter at least 1 day").max(3650, "Maximum 3,650 days").optional(),
    tier: z.enum(["trial", "paid"]).optional(),
  })
  .refine((d) => d.action !== "add_days" || (typeof d.days === "number" && d.days >= 1), {
    message: "Please enter a valid whole number of days (1–3650)",
    path: ["days"],
  });

export const startGameSchema = z.object({
  tableId: z.string().min(1),
  clubSlug: z.string().max(80).optional(),
  playerCount: z.number().int().min(1).max(20).optional().default(2),
});

export const endGameSchema = z.object({
  sessionToken: z.string().optional(),
  action: z.enum(["request", "approve", "reject"]).optional(),
});

export const settlePaymentSchema = z
  .object({
    method: z.enum(["khalti", "esewa", "bank_qr", "qr", "cash", "credit", "split"]),
    paidNowPaisa: z.number().int().min(1).max(500_000_000).optional(),
    paidNowRupees: z.number().finite().positive().max(5_000_000).optional(),
    paidNowMethod: z.enum(["cash", "esewa", "khalti", "bank_qr"]).optional(),
    creditCustomerId: z.string().trim().min(1).max(120).optional(),
    newCustomerName: z.string().trim().min(1, "Customer name is required").max(80).optional(),
    newCustomerPhone: z.string().trim().max(30).nullable().optional(),
    creditAuthorizedBy: z.string().trim().max(100).nullable().optional(),
    creditNote: z.string().trim().max(200).nullable().optional(),
  })
  .refine(
    (d) =>
      (d.method !== "credit" && d.method !== "split") ||
      Boolean(d.creditCustomerId?.trim()) ||
      Boolean(d.newCustomerName?.trim()),
    {
      message: "Select an existing customer or enter a new customer name for Credit / Khata.",
      path: ["newCustomerName"],
    }
  )
  .refine(
    (d) =>
      d.method !== "split" ||
      typeof d.paidNowPaisa === "number" ||
      typeof d.paidNowRupees === "number",
    {
      message: "Enter the amount paid now for Split Payment.",
      path: ["paidNowRupees"],
    }
  );

export const createExpenseSchema = z
  .object({
    category: z.string().trim().min(1, "Expense category is required").max(80),
    item: z.string().trim().max(150).optional().default(""),
    amountPaisa: z.number().int().min(0, "Amount cannot be negative").max(500_000_000).optional(),
    amountRupees: z.number().finite().min(0, "Amount cannot be negative").max(5_000_000).optional(),
    expenseDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
      .optional(),
  })
  .refine((d) => typeof d.amountPaisa === "number" || typeof d.amountRupees === "number", {
    message: "Please enter a valid expense amount (0 or more).",
    path: ["amountRupees"],
  });

export const createCreditCustomerSchema = z.object({
  name: z.string().trim().min(1, "Customer name is required").max(80, "Customer name is too long"),
  phone: z.string().trim().max(30, "Phone number is too long").nullable().optional(),
});

export const recordCreditPaymentSchema = z
  .object({
    amountPaisa: z.number().int().min(1, "Payment amount must be greater than 0").max(500_000_000).optional(),
    amountRupees: z.number().finite().positive("Payment amount must be greater than 0").max(5_000_000).optional(),
    paymentMethod: z.enum(["cash", "esewa", "khalti", "bank_qr"]).optional().default("cash"),
    note: z.string().trim().max(200).nullable().optional(),
  })
  .refine((d) => typeof d.amountPaisa === "number" || typeof d.amountRupees === "number", {
    message: "Please enter a valid payment amount.",
    path: ["amountRupees"],
  });

export const updatePlayersSchema = z.object({
  playerCount: z.number().int().min(1).max(20),
});

export const updateFramesSchema = z.object({
  framesPlayed: z.number().int().min(1).max(999),
});

export const menuBillItemSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  name: z.string().trim().min(1, "Item name cannot be empty").max(80),
  qty: z.number().int().min(1).max(999),
  ratePaisa: z.number().int().min(0).max(50_000_000),
});

export const updateMenuSchema = z.object({
  items: z.array(menuBillItemSchema).max(200),
});

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url("Valid push endpoint URL is required").max(2048),
  keys: z.object({
    p256dh: z.string().min(10).max(512),
    auth: z.string().min(6).max(256),
  }),
  deviceType: z.enum(["mobile", "desktop"]).optional(),
});

export const deletePushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(2048),
});

export const themeSchema = z.object({
  theme: z.enum(["dark", "gray", "light"]),
});

export const MAX_CLUB_TABLES = 50;

export const tableConfigSchema = z.object({
  tableId: z.string().min(1),
  name: z.string().trim().min(1, "Table name cannot be empty").max(60).optional(),
  mode: z.enum(["snooker", "pool"]).optional(),
  customRatePerMinutePaisa: z.number().int().min(0).max(500_000).nullable().optional(),
  customRatePerFramePaisa: z.number().int().min(0).max(5_000_000).nullable().optional(),
  ratePerMin: z.number().finite().min(0).max(5_000).nullable().optional(),
  ratePerHr: z.number().finite().min(0).max(300_000).nullable().optional(),
  ratePerFrame: z.number().finite().min(0).max(50_000).nullable().optional(),
  customQrImage: z.string().max(4_000_000).nullable().optional(),
});

export const tableBatchConfigSchema = z.union([
  tableConfigSchema,
  z.object({
    tables: z.array(tableConfigSchema).min(1).max(MAX_CLUB_TABLES),
  }),
]);

export const vaultConfigSchema = z.object({
  clubName: z.string().trim().min(2, "Club name must be at least 2 characters").max(100).optional(),
  activeTableCount: z
    .number()
    .int("Number of tables must be a whole number")
    .min(1, "Number of tables must be at least 1")
    .max(MAX_CLUB_TABLES, `Number of tables cannot exceed ${MAX_CLUB_TABLES}`)
    .optional(),
  ratePerMinutePaisa: z.number().int().min(0).max(500_000).optional(),
  ratePerFramePaisa: z.number().int().min(0).max(5_000_000).optional(),
  esewaQrImage: z.string().max(4_000_000).nullable().optional(),
  khaltiQrImage: z.string().max(4_000_000).nullable().optional(),
  bankQrImage: z.string().max(4_000_000).nullable().optional(),
  theme: z.enum(["dark", "gray", "light"]).optional(),
  applyDefaultRateToAll: z.boolean().optional(),
  tables: z
    .array(
      z.object({
        tableId: z.string().min(1),
        name: z.string().trim().min(1, "Table name cannot be empty").max(60).optional(),
        mode: z.enum(["snooker", "pool"]).optional(),
        customRatePerMinutePaisa: z.number().int().min(0).max(500_000).nullable().optional(),
        customRatePerFramePaisa: z.number().int().min(0).max(5_000_000).nullable().optional(),
        ratePerMin: z.number().finite().min(0).max(5_000).nullable().optional(),
        ratePerHr: z.number().finite().min(0).max(300_000).nullable().optional(),
        ratePerFrame: z.number().finite().min(0).max(50_000).nullable().optional(),
      })
    )
    .max(MAX_CLUB_TABLES)
    .optional(),
});
