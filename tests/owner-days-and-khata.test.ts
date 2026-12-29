import { beforeEach, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/lib/db";
import { registerClubByEmail } from "@/lib/auth";
import {
  addClubExpense,
  createClubCreditCustomer,
  endTableSession,
  getClubCreditLedger,
  getClubExpensesAndPnl,
  getDashboardSnapshot,
  listClubCreditCustomers,
  manageAccountSubscription,
  recordClubCreditPayment,
  removeClubExpense,
  settleTablePayment,
  startTableSession,
  updateSessionMenuItems,
  updateTableConfig,
  updateVaultSettings,
} from "@/lib/house-engine";
import { rupeesToPaisa } from "@/lib/money";
import { ownerAccountActionSchema } from "@/lib/validators";

describe("Owner Custom Days & Customer Credit / Khata System", () => {
  beforeEach(() => {
    resetDbForTests(":memory:");
  });

  async function createRegisteredAccount(email = "khata.club@gmail.com") {
    const t0 = new Date("2026-12-29T10:00:00.000Z");
    const acc = await registerClubByEmail({
      email,
      password: "CuePayTestPassword1!",
    });
    return { acc, clubId: acc.clubId!, t0 };
  }

  it("allows Owner to add custom whole days (7d free trial, 14d extension) from today or current expiry", async () => {
    const { acc, t0 } = await createRegisteredAccount("trial.days@gmail.com");

    // Reject 0 or fractional days via schema
    expect(
      ownerAccountActionSchema.safeParse({ accountId: acc.id, action: "add_days", days: 0 }).success
    ).toBe(false);
    expect(
      ownerAccountActionSchema.safeParse({ accountId: acc.id, action: "add_days", days: 3.5 }).success
    ).toBe(false);
    expect(
      ownerAccountActionSchema.safeParse({ accountId: acc.id, action: "add_days", days: 7 }).success
    ).toBe(true);

    // 1. Add 7-day free trial to pending account -> starts from t0
    const after7 = await manageAccountSubscription({
      accountId: acc.id,
      action: "add_days",
      days: 7,
      tier: "trial",
      ownerEmail: "hridayaadhikari700@gmail.com",
      serverNow: t0,
    });
    expect(after7).not.toBeNull();
    expect(after7!.status).toBe("active");
    expect(after7!.subscriptionTier).toBe("trial");
    expect(after7!.isExpired).toBe(false);
    expect(after7!.daysRemaining).toBe(7);
    expect(after7!.subscriptionExpiresAt).toBe(new Date(t0.getTime() + 7 * 86_400_000).toISOString());

    // 2. Add 14 more days while still active (1 day later) -> extends from existing expiry (t0 + 21d)
    const t1 = new Date(t0.getTime() + 1 * 86_400_000);
    const after21 = await manageAccountSubscription({
      accountId: acc.id,
      action: "add_days",
      days: 14,
      ownerEmail: "hridayaadhikari700@gmail.com",
      serverNow: t1,
    });
    expect(after21!.subscriptionExpiresAt).toBe(new Date(t0.getTime() + 21 * 86_400_000).toISOString());
    expect(after21!.daysRemaining).toBe(20);

    // 3. After expiry (t0 + 30d), adding 10 days starts from today (t30 + 10d)
    const t30 = new Date(t0.getTime() + 30 * 86_400_000);
    const afterExpiredAdd = await manageAccountSubscription({
      accountId: acc.id,
      action: "add_days",
      days: 10,
      ownerEmail: "hridayaadhikari700@gmail.com",
      serverNow: t30,
    });
    expect(afterExpiredAdd!.isExpired).toBe(false);
    expect(afterExpiredAdd!.daysRemaining).toBe(10);
    expect(afterExpiredAdd!.subscriptionExpiresAt).toBe(
      new Date(t30.getTime() + 10 * 86_400_000).toISOString()
    );
  });

  it("saves itemized checkout bills to Credit / Khata, supports search, partial/full repayments, and isolates cash/QR totals", async () => {
    const { acc, clubId, t0 } = await createRegisteredAccount("khata.test@gmail.com");
    await manageAccountSubscription({
      accountId: acc.id,
      action: "add_days",
      days: 7,
      ownerEmail: "hridayaadhikari700@gmail.com",
      serverNow: t0,
    });

    await updateVaultSettings(clubId, {
      clubName: "Lalitpur Snooker Lounge",
      activeTableCount: 2,
      ratePerMinutePaisa: rupeesToPaisa(5),
      ratePerFramePaisa: rupeesToPaisa(60),
    });

    await updateTableConfig(clubId, {
      tableId: "table-1",
      name: "Snooker 1",
      mode: "snooker",
      ratePerMin: 5,
    });

    // Start game on Snooker 1, add Momo + Tea, play 10 minutes -> Play Rs. 50 + Menu Rs. 340 = Rs. 390
    const started = await startTableSession({
      clubId,
      tableId: "table-1",
      playerCount: 2,
      serverNow: t0,
    });
    await updateSessionMenuItems(clubId, started.session.id, [
      { id: "m1", name: "Momo (Chicken)", qty: 2, ratePaisa: rupeesToPaisa(150) },
      { id: "m2", name: "Black Tea", qty: 1, ratePaisa: rupeesToPaisa(40) },
    ]);

    const t10 = new Date(t0.getTime() + 10 * 60_000);
    await endTableSession({
      sessionId: started.session.id,
      staffClubId: clubId,
      serverNow: t10,
    });

    // Settle onto Credit / Khata by creating new customer "Ram" with Authorized By & Note
    const settled = await settleTablePayment({
      sessionId: started.session.id,
      clubId,
      method: "credit",
      credit: {
        newCustomerName: "Ram",
        newCustomerPhone: "9841000001",
        authorizedBy: "Sushil Manager",
        note: "Will pay tomorrow evening",
      },
      settledBy: { id: acc.id, fullName: "Manager", role: "manager" },
      serverNow: new Date(t10.getTime() + 30_000),
    });

    expect(settled.table.status).toBe("available");
    expect(settled.session.status).toBe("paid");
    expect(settled.session.paymentMethod).toBe("credit");
    expect(settled.creditCustomer?.name).toBe("Ram");
    expect(settled.creditCustomer?.phone).toBe("9841000001");
    expect(settled.creditCustomer?.balancePaisa).toBe(rupeesToPaisa(390));
    expect(settled.creditEntry?.menuItems).toHaveLength(2);
    expect(settled.creditEntry?.playFeePaisa).toBe(rupeesToPaisa(50));
    expect(settled.creditEntry?.menuSubtotalPaisa).toBe(rupeesToPaisa(340));
    expect(settled.creditEntry?.amountPaisa).toBe(rupeesToPaisa(390));
    expect(settled.creditEntry?.previousBalancePaisa).toBe(0);
    expect(settled.creditEntry?.balanceAfterPaisa).toBe(rupeesToPaisa(390));
    expect(settled.creditEntry?.authorizedBy).toBe("Sushil Manager");
    expect(settled.creditEntry?.note).toBe("Will pay tomorrow evening");

    // Verify today's Cash & QR collected are NOT inflated by unpaid Credit / Khata
    const dash = await getDashboardSnapshot(clubId, new Date(t10.getTime() + 60_000));
    expect(dash.stats.todayCashPaisa).toBe(0);
    expect(dash.stats.todayQrPaisa).toBe(0);
    expect(dash.stats.todayTotalPaisa).toBe(0);
    expect(dash.stats.todayCreditPaisa).toBe(rupeesToPaisa(390));

    // Create customers out of order and verify alphabetical A-Z sorting + search by name and phone
    await createClubCreditCustomer(clubId, { name: "Sita", phone: "9801234567", serverNow: t10 });
    await createClubCreditCustomer(clubId, { name: "Aarav", phone: "9809998888", serverNow: t10 });

    const allSorted = await listClubCreditCustomers(clubId);
    expect(allSorted.customers.map((c) => c.name)).toEqual(["Aarav", "Ram", "Sita"]);

    const searchByName = await listClubCreditCustomers(clubId, "ram");
    expect(searchByName.customers).toHaveLength(1);
    expect(searchByName.customers[0].name).toBe("Ram");

    const searchByPhone = await listClubCreditCustomers(clubId, "9841000001");
    expect(searchByPhone.customers).toHaveLength(1);
    expect(searchByPhone.customers[0].name).toBe("Ram");
    expect(searchByPhone.summary.totalPendingPaisa).toBe(rupeesToPaisa(390));

    // Record a partial repayment of Rs. 190 -> Remaining due Rs. 200
    const ramId = settled.creditCustomer!.id;
    const partial = await recordClubCreditPayment({
      clubId,
      customerId: ramId,
      amountPaisa: rupeesToPaisa(190),
      paymentMethod: "cash",
      note: "Partial cash payment",
      recordedBy: { id: acc.id, fullName: "Manager", role: "manager" },
      serverNow: new Date(t10.getTime() + 120_000),
    });
    expect(partial.customer.totalPaidPaisa).toBe(rupeesToPaisa(190));
    expect(partial.customer.balancePaisa).toBe(rupeesToPaisa(200));
    expect(partial.entry.type).toBe("payment");
    expect(partial.entry.previousBalancePaisa).toBe(rupeesToPaisa(390));
    expect(partial.entry.balanceAfterPaisa).toBe(rupeesToPaisa(200));
    expect(partial.entry.authorizedBy).toBe("Manager");

    // Overpayment (> Rs. 200) must be rejected
    await expect(
      recordClubCreditPayment({
        clubId,
        customerId: ramId,
        amountPaisa: rupeesToPaisa(250),
        paymentMethod: "esewa",
      })
    ).rejects.toThrow(/exceeds pending balance/i);

    // Final repayment of Rs. 200 settles balance to 0
    const full = await recordClubCreditPayment({
      clubId,
      customerId: ramId,
      amountPaisa: rupeesToPaisa(200),
      paymentMethod: "esewa",
      serverNow: new Date(t10.getTime() + 180_000),
    });
    expect(full.customer.balancePaisa).toBe(0);
    expect(full.customer.totalPaidPaisa).toBe(rupeesToPaisa(390));

    // Ledger contains 3 chronological entries (2 payments + 1 itemized credit bill)
    const ledger = await getClubCreditLedger(clubId, ramId);
    expect(ledger.customer.balancePaisa).toBe(0);
    expect(ledger.entries).toHaveLength(3);
    const billEntry = ledger.entries.find((e) => e.type === "credit_bill")!;
    expect(billEntry.tableName).toBe("Snooker 1");
    expect(billEntry.menuItems[0].name).toBe("Momo (Chicken)");
    expect(billEntry.menuItems[0].qty).toBe(2);
    expect(billEntry.amountPaisa).toBe(rupeesToPaisa(390));
  });

  it("supports 0 rates (>= 0), Split Payment (5000 Cash + 5000 Credit on 10000 bill), and Expense Tracker P&L", async () => {
    const { acc, clubId, t0 } = await createRegisteredAccount("split.pnl.test@gmail.com");
    await manageAccountSubscription({
      accountId: acc.id,
      action: "add_days",
      days: 7,
      ownerEmail: "hridayaadhikari700@gmail.com",
      serverNow: t0,
    });

    await updateVaultSettings(clubId, {
      clubName: "Everest Cue Arena",
      activeTableCount: 2,
    });

    // 1. Test 0 Rate/min (Snooker) and 0 Rate/frame (Pool) cleanly
    await updateTableConfig(clubId, {
      tableId: "table-1",
      name: "Free Practice 1",
      mode: "snooker",
      ratePerMin: 0,
      ratePerFrame: null,
    });
    await updateTableConfig(clubId, {
      tableId: "table-2",
      name: "Free Pool 2",
      mode: "pool",
      ratePerMin: null,
      ratePerFrame: 0,
    });

    const zeroSnap = await getDashboardSnapshot(clubId, t0);
    expect(zeroSnap.tables[0].billingType).toBe("minute");
    expect(zeroSnap.tables[0].customRatePerMinutePaisa).toBe(0);
    expect(zeroSnap.tables[0].effectiveRatePerMinutePaisa).toBe(0);
    expect(zeroSnap.tables[1].billingType).toBe("frame");
    expect(zeroSnap.tables[1].customRatePerFramePaisa).toBe(0);
    expect(zeroSnap.tables[1].effectiveRatePerFramePaisa).toBe(0);

    // 2. Run a 10,000 NPR bill (0 play + 10,000 menu) -> Split 5,000 Cash + 5,000 Credit to "Ram"
    const started = await startTableSession({
      clubId,
      tableId: "table-1",
      serverNow: t0,
    });
    await updateSessionMenuItems(clubId, started.session.id, [
      { id: "m1", name: "VIP Snooker Package", qty: 1, ratePaisa: rupeesToPaisa(10_000) },
    ]);
    const t5 = new Date(t0.getTime() + 5 * 60_000);
    await endTableSession({ sessionId: started.session.id, staffClubId: clubId, serverNow: t5 });

    const splitRes = await settleTablePayment({
      sessionId: started.session.id,
      clubId,
      method: "split",
      split: {
        paidNowPaisa: rupeesToPaisa(5_000),
        paidNowMethod: "cash",
      },
      credit: {
        newCustomerName: "Ram",
        newCustomerPhone: "9841999999",
        authorizedBy: "Club Manager",
        note: "Half paid cash",
      },
      settledBy: { id: acc.id, fullName: "Manager", role: "manager" },
      serverNow: new Date(t5.getTime() + 10_000),
    });

    expect(splitRes.session.paymentMethod).toBe("split");
    expect(splitRes.session.paidNowPaisa).toBe(rupeesToPaisa(5_000));
    expect(splitRes.session.creditAmountPaisa).toBe(rupeesToPaisa(5_000));
    expect(splitRes.creditCustomer?.balancePaisa).toBe(rupeesToPaisa(5_000));
    expect(splitRes.creditEntry?.totalBillPaisa).toBe(rupeesToPaisa(10_000));
    expect(splitRes.creditEntry?.paidNowPaisa).toBe(rupeesToPaisa(5_000));
    expect(splitRes.creditEntry?.amountPaisa).toBe(rupeesToPaisa(5_000));

    // Confirm Cash/QR dashboard stats reflect exact 5,000 collected + 5,000 credit
    const afterSplitSnap = await getDashboardSnapshot(clubId, new Date(t5.getTime() + 20_000));
    expect(afterSplitSnap.stats.todayCashPaisa).toBe(rupeesToPaisa(5_000));
    expect(afterSplitSnap.stats.todayTotalPaisa).toBe(rupeesToPaisa(5_000));
    expect(afterSplitSnap.stats.todayCreditPaisa).toBe(rupeesToPaisa(5_000));

    // 3. Test Expense Tracker & P&L (Today / Week / Month + 0 amount + Delete)
    const exp1 = await addClubExpense(clubId, {
      category: "Kitchen / Cafe Supplies",
      item: "Tea & Milk",
      amountPaisa: rupeesToPaisa(1_500),
      recordedBy: { id: acc.id, fullName: "Manager", role: "manager" },
      serverNow: t5,
    });
    const exp2 = await addClubExpense(clubId, {
      category: "Promo Sample",
      item: "Free chalk",
      amountPaisa: 0,
      recordedBy: { id: acc.id, fullName: "Manager", role: "manager" },
      serverNow: t5,
    });

    const pnlToday = await getClubExpensesAndPnl(clubId, "today", t5);
    expect(pnlToday.pnl.collectedRevenuePaisa).toBe(rupeesToPaisa(5_000));
    expect(pnlToday.pnl.creditSalesBilledPaisa).toBe(rupeesToPaisa(5_000));
    expect(pnlToday.pnl.totalRevenuePaisa).toBe(rupeesToPaisa(10_000));
    expect(pnlToday.pnl.loggedExpensesPaisa).toBe(rupeesToPaisa(1_500));
    expect(pnlToday.pnl.netProfitPaisa).toBe(rupeesToPaisa(8_500));
    expect(pnlToday.dueCustomers).toHaveLength(1);
    expect(pnlToday.dueCustomers[0].name).toBe("Ram");
    expect(pnlToday.totalCreditDuePaisa).toBe(rupeesToPaisa(5_000));

    await removeClubExpense(clubId, exp1.id);
    await removeClubExpense(clubId, exp2.id);
    const pnlAfterDelete = await getClubExpensesAndPnl(clubId, "today", t5);
    expect(pnlAfterDelete.expenses).toHaveLength(0);
    expect(pnlAfterDelete.pnl.loggedExpensesPaisa).toBe(0);
    expect(pnlAfterDelete.pnl.netProfitPaisa).toBe(rupeesToPaisa(10_000));
  });
});
