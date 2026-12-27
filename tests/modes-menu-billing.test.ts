import { beforeEach, describe, expect, it } from "vitest";
import { getStore, resetDbForTests } from "@/lib/db";
import { registerClubByEmail } from "@/lib/auth";
import {
  endTableSession,
  getDashboardSnapshot,
  getLivePlayerSession,
  manageAccountSubscription,
  requestEndTableSession,
  settleTablePayment,
  startTableSession,
  updateSessionFrames,
  updateSessionMenuItems,
  updateTableConfig,
  updateVaultSettings,
} from "@/lib/house-engine";
import { resolveTableBillingType } from "@/lib/billing";
import { rupeesToPaisa } from "@/lib/money";
import {
  detectPushDeviceType,
  removeClubPushSubscription,
  saveClubPushSubscription,
  sendClubPushNotification,
  summarizePushSubscriptions,
} from "@/lib/push";

describe("CuePay Snooker/Pool Modes, Frame Billing & Menu Billing", () => {
  beforeEach(() => {
    resetDbForTests(":memory:");
  });

  async function createApprovedClub() {
    const t0 = new Date("2026-12-27T10:00:00.000Z");
    const acc = await registerClubByEmail({
      email: "snooker.pool.club@gmail.com",
      password: "CuePayTestPassword1!",
    });
    await manageAccountSubscription({
      accountId: acc.id,
      action: "approve",
      ownerEmail: "hridayaadhikari700@gmail.com",
      serverNow: t0,
    });
    return { clubId: acc.clubId!, t0 };
  }

  it("configures Snooker (rate/min) and Pool (rate/frame) tables, preserves custom rates on mode switch, and persists them", async () => {
    const { clubId } = await createApprovedClub();

    await updateVaultSettings(clubId, {
      clubName: "Kathmandu Cue House",
      activeTableCount: 3,
      ratePerMinutePaisa: rupeesToPaisa(5),
      ratePerFramePaisa: rupeesToPaisa(60),
    });

    await updateTableConfig(clubId, {
      tableId: "table-1",
      name: "Snooker Table 1",
      mode: "snooker",
      ratePerMin: 6,
    });

    await updateTableConfig(clubId, {
      tableId: "table-2",
      name: "Pool Table 1",
      mode: "pool",
      ratePerFrame: 80,
    });

    const snap = await getDashboardSnapshot(clubId);
    expect(snap.config.clubName).toBe("Kathmandu Cue House");
    expect(snap.config.ratePerFramePaisa).toBe(6000);

    const t1 = snap.tables.find((t) => t.tableCode === "table-1")!;
    const t2 = snap.tables.find((t) => t.tableCode === "table-2")!;
    const t3 = snap.tables.find((t) => t.tableCode === "table-3")!;

    expect(t1.name).toBe("Snooker Table 1");
    expect(t1.mode).toBe("snooker");
    expect(t1.effectiveRatePerMinutePaisa).toBe(600);

    expect(t2.name).toBe("Pool Table 1");
    expect(t2.mode).toBe("pool");
    expect(t2.customRatePerFramePaisa).toBe(8000);
    expect(t2.effectiveRatePerFramePaisa).toBe(8000);

    expect(t3.mode).toBe("snooker");
    expect(t3.effectiveRatePerFramePaisa).toBe(6000);

    // Switching Pool Table 1 -> Snooker -> Pool preserves its name and custom Pool rate cleanly
    await updateTableConfig(clubId, { tableId: t2.id, mode: "snooker" });
    const switchedToSnooker = (await getDashboardSnapshot(clubId)).tables.find(
      (t) => t.id === t2.id
    )!;
    expect(switchedToSnooker.mode).toBe("snooker");
    expect(switchedToSnooker.name).toBe("Pool Table 1");
    expect(switchedToSnooker.customRatePerFramePaisa).toBe(8000);

    await updateTableConfig(clubId, { tableId: t2.id, mode: "pool" });
    const switchedBackToPool = (await getDashboardSnapshot(clubId)).tables.find(
      (t) => t.id === t2.id
    )!;
    expect(switchedBackToPool.mode).toBe("pool");
    expect(switchedBackToPool.name).toBe("Pool Table 1");
    expect(switchedBackToPool.effectiveRatePerFramePaisa).toBe(8000);
  });

  it("bills Pool tables by framesPlayed × ratePerFrame and allows adjusting frames before and during checkout", async () => {
    const { clubId, t0 } = await createApprovedClub();

    await updateVaultSettings(clubId, {
      clubName: "Everest Pool & Snooker",
      activeTableCount: 2,
      ratePerMinutePaisa: rupeesToPaisa(5),
      ratePerFramePaisa: rupeesToPaisa(50),
    });

    await updateTableConfig(clubId, {
      tableId: "table-2",
      name: "Pool Table 1",
      mode: "pool",
      ratePerFrame: 75,
    });

    // Starts at 1 frame = Rs. 75 (7500 paisa)
    const started = await startTableSession({
      clubId,
      tableId: "table-2",
      playerCount: 2,
      serverNow: t0,
    });
    expect(started.session.mode).toBe("pool");
    expect(started.session.framesPlayed).toBe(1);
    expect(started.session.ratePerFramePaisa).toBe(7500);
    expect(started.session.sessionNumber).toBe(1);

    // Tap +1 Frame twice -> 3 frames = Rs. 225 (22500 paisa)
    await updateSessionFrames(clubId, started.session.id, 3);
    const midSnap = await getDashboardSnapshot(clubId, new Date(t0.getTime() + 12 * 60_000));
    const poolCard = midSnap.tables.find((t) => t.tableCode === "table-2")!;
    expect(poolCard.activeSession?.framesPlayed).toBe(3);
    expect(poolCard.activeSession?.playCostPaisa).toBe(22500);
    expect(poolCard.activeSession?.currentAmountPaisa).toBe(22500);

    // End session freezes play fee at 3 frames = 22500
    const ended = await endTableSession({
      sessionId: started.session.id,
      staffClubId: clubId,
      serverNow: new Date(t0.getTime() + 15 * 60_000),
    });
    expect(ended.session.playFeePaisa).toBe(22500);
    expect(ended.session.finalAmountPaisa).toBe(22500);

    // Adjust frames right on checkout (+1 Frame -> 4 frames = Rs. 300)
    const adjusted = await updateSessionFrames(clubId, started.session.id, 4);
    expect(adjusted.framesPlayed).toBe(4);
    expect(adjusted.playFeePaisa).toBe(30000);
    expect(adjusted.finalAmountPaisa).toBe(30000);
  });

  it("adds Menu Billing items (Momo Chicken × 2 @ 150 = 300) and computes combined checkout grand total", async () => {
    const { clubId, t0 } = await createApprovedClub();

    await updateVaultSettings(clubId, {
      clubName: "Royal Snooker & Pool",
      activeTableCount: 2,
      ratePerMinutePaisa: rupeesToPaisa(5),
      ratePerFramePaisa: rupeesToPaisa(50),
    });

    await updateTableConfig(clubId, {
      tableId: "table-1",
      name: "Snooker Table 1",
      mode: "snooker",
      ratePerMin: 5,
    });

    const started = await startTableSession({
      clubId,
      tableId: "table-1",
      playerCount: 2,
      serverNow: t0,
    });

    // Add Momo (Chicken) × 2 @ NPR 150 = NPR 300, plus Tea (Milk) × 2 @ NPR 40 = NPR 80 -> Menu subtotal NPR 380
    const withMenu = await updateSessionMenuItems(clubId, started.session.id, [
      { id: "m1", name: "Momo (Chicken)", qty: 2, ratePaisa: rupeesToPaisa(150) },
      { id: "m2", name: "Tea (Milk)", qty: 2, ratePaisa: rupeesToPaisa(40) },
    ]);
    expect(withMenu.menuItems).toHaveLength(2);
    expect(withMenu.menuItems[0].amountPaisa).toBe(30000);
    expect(withMenu.menuItems[1].amountPaisa).toBe(8000);
    expect(withMenu.menuSubtotalPaisa).toBe(38000);

    // After 10 minutes @ NPR 5/min -> Play Fee = NPR 50 (5000 paisa) + Menu = NPR 380 (38000 paisa) => Grand Total NPR 430 (43000 paisa)
    const t10 = new Date(t0.getTime() + 10 * 60_000);
    const livePlayer = (await getLivePlayerSession(started.session.id, t10))!;
    expect(livePlayer.clubName).toBe("Royal Snooker & Pool");
    expect(livePlayer.bill.playCostPaisa).toBe(5000);
    expect(livePlayer.bill.menuSubtotalPaisa).toBe(38000);
    expect(livePlayer.bill.totalPaisa).toBe(43000);

    const ended = await endTableSession({
      sessionId: started.session.id,
      staffClubId: clubId,
      serverNow: t10,
    });
    expect(ended.session.playFeePaisa).toBe(5000);
    expect(ended.session.menuSubtotalPaisa).toBe(38000);
    expect(ended.session.finalAmountPaisa).toBe(43000);

    // Edit menu before settlement: remove Tea, keep Momo (Chicken) × 2 @ 150 = 300 -> Grand Total NPR 350
    const edited = await updateSessionMenuItems(clubId, started.session.id, [
      { id: "m1", name: "Momo (Chicken)", qty: 2, ratePaisa: rupeesToPaisa(150) },
    ]);
    expect(edited.menuSubtotalPaisa).toBe(30000);
    expect(edited.finalAmountPaisa).toBe(35000);

    // Settle via Cash -> records combined total and increments session number on next game
    const settled = await settleTablePayment({
      sessionId: started.session.id,
      clubId,
      method: "cash",
      serverNow: new Date(t10.getTime() + 60_000),
    });
    expect(settled.session.status).toBe("paid");
    expect(settled.session.finalAmountPaisa).toBe(35000);

    const nextStarted = await startTableSession({
      clubId,
      tableId: "table-1",
      playerCount: 2,
      serverNow: new Date(t10.getTime() + 120_000),
    });
    expect(nextStarted.session.sessionNumber).toBe(2);
  });

  it("drives timer vs. frame billing by whichever rate box is filled (including Pool billed per minute and Snooker billed per frame)", async () => {
    const { clubId, t0 } = await createApprovedClub();

    await updateVaultSettings(clubId, {
      clubName: "Flex Cue Club",
      activeTableCount: 2,
    });

    // Pool table with ONLY Rate / min = 10 filled -> live timer billing!
    await updateTableConfig(clubId, {
      tableId: "table-1",
      name: "Pool Timed 1",
      mode: "pool",
      customRatePerMinutePaisa: rupeesToPaisa(10),
      customRatePerFramePaisa: null,
    });

    // Snooker table with ONLY Rate / frame = 120 filled -> frame billing!
    await updateTableConfig(clubId, {
      tableId: "table-2",
      name: "Snooker Frame 2",
      mode: "snooker",
      customRatePerMinutePaisa: null,
      customRatePerFramePaisa: rupeesToPaisa(120),
    });

    const snap = await getDashboardSnapshot(clubId);
    expect(snap.tables[0].mode).toBe("pool");
    expect(snap.tables[0].billingType).toBe("minute");
    expect(snap.tables[0].customRatePerMinutePaisa).toBe(rupeesToPaisa(10));
    expect(snap.tables[0].customRatePerFramePaisa).toBeNull();
    expect(snap.tables[1].mode).toBe("snooker");
    expect(snap.tables[1].billingType).toBe("frame");
    expect(snap.tables[1].customRatePerMinutePaisa).toBeNull();
    expect(snap.tables[1].customRatePerFramePaisa).toBe(rupeesToPaisa(120));

    // Legacy safety: if both somehow exist in legacy Firestore data, follow table's mode
    expect(
      resolveTableBillingType({
        mode: "snooker",
        customRatePerMinutePaisa: 3000,
        customRatePerFramePaisa: 5000,
      })
    ).toBe("minute");
    expect(
      resolveTableBillingType({
        mode: "pool",
        customRatePerMinutePaisa: 3000,
        customRatePerFramePaisa: 5000,
      })
    ).toBe("frame");

    // Switching Table 1 to Rate / frame = 50 automatically clears Rate / min to null
    await updateTableConfig(clubId, {
      tableId: "table-1",
      mode: "pool",
      ratePerFrame: 50,
    });
    const afterFrame = (await getDashboardSnapshot(clubId)).tables[0];
    expect(afterFrame.customRatePerFramePaisa).toBe(rupeesToPaisa(50));
    expect(afterFrame.customRatePerMinutePaisa).toBeNull();
    expect(afterFrame.billingType).toBe("frame");

    // Switching Table 1 back to Rate / min = 10 automatically clears Rate / frame to null
    await updateTableConfig(clubId, {
      tableId: "table-1",
      mode: "pool",
      ratePerMin: 10,
    });
    const afterMin = (await getDashboardSnapshot(clubId)).tables[0];
    expect(afterMin.customRatePerMinutePaisa).toBe(rupeesToPaisa(10));
    expect(afterMin.customRatePerFramePaisa).toBeNull();
    expect(afterMin.billingType).toBe("minute");

    // Start both and verify billing math
    const s1 = await startTableSession({ clubId, tableId: "table-1", serverNow: t0 });
    expect(s1.session.mode).toBe("pool");
    expect(s1.session.billingType).toBe("minute");

    const s2 = await startTableSession({ clubId, tableId: "table-2", serverNow: t0 });
    expect(s2.session.mode).toBe("snooker");
    expect(s2.session.billingType).toBe("frame");

    await updateSessionFrames(clubId, s2.session.id, 3);

    const t5 = new Date(t0.getTime() + 5 * 60_000);
    const ended1 = await endTableSession({ sessionId: s1.session.id, staffClubId: clubId, serverNow: t5 });
    expect(ended1.session.finalAmountPaisa).toBe(rupeesToPaisa(50)); // 5 min * NPR 10/min

    const ended2 = await endTableSession({ sessionId: s2.session.id, staffClubId: clubId, serverNow: t5 });
    expect(ended2.session.finalAmountPaisa).toBe(rupeesToPaisa(360)); // 3 frames * NPR 120/frame
  });

  it("saves, tags mobile vs desktop, lists, and deletes club push subscriptions cleanly", async () => {
    const { clubId } = await createApprovedClub();
    const mobileEndpoint = "https://fcm.googleapis.com/fcm/send/mobile-device-token-123";
    const desktopEndpoint = "https://fcm.googleapis.com/fcm/send/desktop-device-token-456";

    expect(
      detectPushDeviceType("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/125.0 Mobile Safari/537.36")
    ).toBe("mobile");
    expect(
      detectPushDeviceType("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0 Safari/537.36")
    ).toBe("desktop");

    await saveClubPushSubscription({
      clubId,
      accountId: "mgr_1",
      endpoint: mobileEndpoint,
      keys: { p256dh: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U", auth: "tBHItJI5svbpez7KI4CCXg" },
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36",
    });

    await saveClubPushSubscription({
      clubId,
      accountId: "mgr_1",
      endpoint: desktopEndpoint,
      keys: { p256dh: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U", auth: "tBHItJI5svbpez7KI4CCXg" },
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0 Safari/537.36",
    });

    // Upsert/refresh mobile subscription preserves single mobile doc with updated timestamp
    await saveClubPushSubscription({
      clubId,
      accountId: "mgr_1",
      endpoint: mobileEndpoint,
      keys: { p256dh: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U", auth: "tBHItJI5svbpez7KI4CCXg" },
      deviceType: "mobile",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148",
    });

    const listed = await getStore().listClubPushSubscriptions(clubId);
    expect(listed).toHaveLength(2);
    const summary = summarizePushSubscriptions(listed);
    expect(summary.total).toBe(2);
    expect(summary.mobileCount).toBe(1);
    expect(summary.desktopCount).toBe(1);

    await removeClubPushSubscription(clubId, mobileEndpoint);
    await removeClubPushSubscription(clubId, desktopEndpoint);
    const afterDelete = await getStore().listClubPushSubscriptions(clubId);
    expect(afterDelete).toHaveLength(0);

    // Exercise web-push VAPID initialization safely when no subscriptions remain
    const dispatchRes = await sendClubPushNotification(clubId, {
      title: "CuePay — End Game Request",
      body: "Table 2 (Pool) requested to end game • Bill: Rs. 100",
      eventType: "end",
    });
    expect(dispatchRes.total).toBe(0);
    expect(dispatchRes.mobileTotal).toBe(0);
    expect(dispatchRes.desktopTotal).toBe(0);
    expect(dispatchRes.sent).toBe(0);
  });

  it("keeps player End Game requests manually controlled by manager without closing or settling the table", async () => {
    const { clubId, t0 } = await createApprovedClub();
    await updateTableConfig(clubId, {
      tableId: "table-1",
      name: "Snooker Table 1",
      mode: "snooker",
      ratePerMin: 10,
    });

    const started = await startTableSession({
      clubId,
      tableId: "table-1",
      serverNow: t0,
    });

    // Player requests End Game at +5 min
    const t5 = new Date(t0.getTime() + 5 * 60_000);
    const reqRes = await requestEndTableSession({
      sessionId: started.session.id,
      serverNow: t5,
    });

    // Must remain active with endRequestedAt set — NEVER auto-ended or settled
    expect(reqRes.session.status).toBe("active");
    expect(reqRes.session.endRequestedAt).toBe(t5.toISOString());
    expect(reqRes.session.endedAt).toBeNull();
    expect(reqRes.table.status).toBe("active");

    const dash = await getDashboardSnapshot(clubId, t5);
    expect(dash.endGameRequests).toHaveLength(1);
    expect(dash.endGameRequests[0].id).toBe(started.table.id);
    expect(dash.queuedBills).toHaveLength(0);
  });
});
