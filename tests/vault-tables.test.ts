import { beforeEach, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/lib/db";
import { registerClubByEmail } from "@/lib/auth";
import {
  endTableSession,
  getDashboardSnapshot,
  getLivePlayerSession,
  manageAccountSubscription,
  startTableSession,
  updateTableConfig,
  updateTablesBatchConfig,
  updateVaultSettings,
} from "@/lib/house-engine";
import { rupeesToPaisa } from "@/lib/money";
import { vaultConfigSchema } from "@/lib/validators";

describe("CuePay Manager's Vault — Per-Table Custom Names & Rates", () => {
  beforeEach(() => {
    resetDbForTests(":memory:");
  });

  async function createApprovedClub() {
    const t0 = new Date("2026-12-26T10:00:00.000Z");
    const acc = await registerClubByEmail({
      email: "vault.club@gmail.com",
      password: "VaultTestPassword1!",
    });
    await manageAccountSubscription({
      accountId: acc.id,
      action: "approve",
      ownerEmail: "hridayaadhikari700@gmail.com",
      serverNow: t0,
    });
    return { clubId: acc.clubId!, t0 };
  }

  it("sets default rate & table count, customizes individual table names & rates (/min and /hr), and persists them", async () => {
    const { clubId } = await createApprovedClub();

    // 1. Set 5 tables and default rate 4 NPR/min (240 NPR/hr)
    await updateVaultSettings(clubId, {
      clubName: "Everest Snooker",
      activeTableCount: 5,
      ratePerMinutePaisa: rupeesToPaisa(4),
    });

    const initial = await getDashboardSnapshot(clubId);
    expect(initial.config.activeTableCount).toBe(5);
    expect(initial.config.ratePerMinutePaisa).toBe(400);
    expect(initial.config.hourlyRatePaisa).toBe(24000);
    expect(initial.tables).toHaveLength(5);
    expect(initial.tables.map((t) => t.name)).toEqual([
      "Table 1",
      "Table 2",
      "Table 3",
      "Table 4",
      "Table 5",
    ]);
    for (const t of initial.tables) {
      expect(t.customRatePerMinutePaisa).toBeNull();
      expect(t.effectiveRatePerMinutePaisa).toBe(400);
      expect(t.effectiveHourlyRatePaisa).toBe(24000);
    }

    // 2. Rename Table 1 to "Super Table" @ 6 NPR/min (360 NPR/hr), and Table 2 @ 300 NPR/hr (5 NPR/min)
    await updateTablesBatchConfig(clubId, [
      {
        tableId: initial.tables[0].id,
        name: "Super Table",
        ratePerMin: 6,
      },
      {
        tableId: initial.tables[1].id,
        name: "Pool Table",
        ratePerHr: 300,
      },
    ]);

    const afterCustom = await getDashboardSnapshot(clubId);
    expect(afterCustom.tables[0].name).toBe("Super Table");
    expect(afterCustom.tables[0].customRatePerMinutePaisa).toBe(600);
    expect(afterCustom.tables[0].effectiveRatePerMinutePaisa).toBe(600);
    expect(afterCustom.tables[0].effectiveHourlyRatePaisa).toBe(36000);

    expect(afterCustom.tables[1].name).toBe("Pool Table");
    expect(afterCustom.tables[1].customRatePerMinutePaisa).toBe(500);
    expect(afterCustom.tables[1].effectiveRatePerMinutePaisa).toBe(500);
    expect(afterCustom.tables[1].effectiveHourlyRatePaisa).toBe(30000);

    // Unedited tables 3-5 still inherit club default (4 NPR/min)
    for (const idx of [2, 3, 4]) {
      expect(afterCustom.tables[idx].name).toBe(`Table ${idx + 1}`);
      expect(afterCustom.tables[idx].customRatePerMinutePaisa).toBeNull();
      expect(afterCustom.tables[idx].effectiveRatePerMinutePaisa).toBe(400);
    }
  });

  it("increasing table count and changing default rate keeps custom tables intact and appends new tables with defaults", async () => {
    const { clubId } = await createApprovedClub();

    await updateVaultSettings(clubId, {
      activeTableCount: 5,
      ratePerMinutePaisa: rupeesToPaisa(4),
    });

    const snap5 = await getDashboardSnapshot(clubId);
    await updateTableConfig(clubId, {
      tableId: snap5.tables[0].id,
      name: "Super Table",
      customRatePerMinutePaisa: 600,
    });
    await updateTableConfig(clubId, {
      tableId: snap5.tables[1].id,
      name: "VIP Snooker",
      ratePerHr: 300,
    });

    // Increase tables from 5 -> 7 and update club default rate from 4 -> 4.5 NPR/min
    await updateVaultSettings(clubId, {
      activeTableCount: 7,
      ratePerMinutePaisa: rupeesToPaisa(4.5),
    });

    const snap7 = await getDashboardSnapshot(clubId);
    expect(snap7.tables).toHaveLength(7);

    // Custom tables 1 and 2 remain completely intact!
    expect(snap7.tables[0].name).toBe("Super Table");
    expect(snap7.tables[0].customRatePerMinutePaisa).toBe(600);
    expect(snap7.tables[0].effectiveRatePerMinutePaisa).toBe(600);

    expect(snap7.tables[1].name).toBe("VIP Snooker");
    expect(snap7.tables[1].customRatePerMinutePaisa).toBe(500);
    expect(snap7.tables[1].effectiveRatePerMinutePaisa).toBe(500);

    // Appended Tables 6 & 7 use default name & new default rate (4.5 NPR/min = 450 paisa/min)
    expect(snap7.tables[5].name).toBe("Table 6");
    expect(snap7.tables[5].customRatePerMinutePaisa).toBeNull();
    expect(snap7.tables[5].effectiveRatePerMinutePaisa).toBe(450);
    expect(snap7.tables[5].effectiveHourlyRatePaisa).toBe(27000);

    expect(snap7.tables[6].name).toBe("Table 7");
    expect(snap7.tables[6].customRatePerMinutePaisa).toBeNull();
    expect(snap7.tables[6].effectiveRatePerMinutePaisa).toBe(450);

    // Clicking "Apply Default Rate to All" resets all rates to default while preserving custom names
    await updateVaultSettings(clubId, {
      ratePerMinutePaisa: rupeesToPaisa(4),
      applyDefaultRateToAll: true,
    });

    const afterResetAll = await getDashboardSnapshot(clubId);
    expect(afterResetAll.tables[0].name).toBe("Super Table");
    expect(afterResetAll.tables[1].name).toBe("VIP Snooker");
    for (const t of afterResetAll.tables) {
      expect(t.customRatePerMinutePaisa).toBeNull();
      expect(t.effectiveRatePerMinutePaisa).toBe(400);
      expect(t.effectiveHourlyRatePaisa).toBe(24000);
    }
  });

  it("bills sessions using each table's custom rate (falling back to club default) and exposes custom table name everywhere", async () => {
    const { clubId, t0 } = await createApprovedClub();

    await updateVaultSettings(clubId, {
      activeTableCount: 5,
      ratePerMinutePaisa: rupeesToPaisa(4),
      tables: [
        {
          tableId: "table-1",
          name: "Super Table",
          customRatePerMinutePaisa: 600,
        },
      ],
    });

    // Start 10-minute session on "Super Table" (6 NPR/min -> Rs. 60 = 6000 paisa)
    const startedSuper = await startTableSession({
      clubId,
      tableId: "table-1",
      playerCount: 2,
      serverNow: t0,
    });
    expect(startedSuper.table.name).toBe("Super Table");
    expect(startedSuper.session.ratePerMinutePaisa).toBe(600);

    // Start 10-minute session on "Table 3" (no custom rate -> falls back to 4 NPR/min -> Rs. 40 = 4000 paisa)
    const startedDefault = await startTableSession({
      clubId,
      tableId: "table-3",
      playerCount: 2,
      serverNow: t0,
    });
    expect(startedDefault.table.name).toBe("Table 3");
    expect(startedDefault.session.ratePerMinutePaisa).toBe(400);

    const t10 = new Date(t0.getTime() + 10 * 60_000);

    // Live player view shows custom table name and 6 NPR/min bill
    const livePlayerSuper = (await getLivePlayerSession(startedSuper.session.id, t10))!;
    expect(livePlayerSuper.table.name).toBe("Super Table");
    expect(livePlayerSuper.session.ratePerMinutePaisa).toBe(600);
    expect(livePlayerSuper.bill.totalPaisa).toBe(6000);

    // Dashboard snapshot shows custom name and live bill
    const liveDash = await getDashboardSnapshot(clubId, t10);
    expect(liveDash.tables[0].name).toBe("Super Table");
    expect(liveDash.tables[0].activeSession?.currentAmountPaisa).toBe(6000);
    expect(liveDash.tables[2].name).toBe("Table 3");
    expect(liveDash.tables[2].activeSession?.currentAmountPaisa).toBe(4000);

    // Ending sessions freezes exact per-table bills
    const endedSuper = await endTableSession({
      sessionId: startedSuper.session.id,
      staffClubId: clubId,
      serverNow: t10,
    });
    expect(endedSuper.session.finalAmountPaisa).toBe(6000);

    const endedDefault = await endTableSession({
      sessionId: startedDefault.session.id,
      staffClubId: clubId,
      serverNow: t10,
    });
    expect(endedDefault.session.finalAmountPaisa).toBe(4000);
  });

  it("supports up to 50 tables, validates table count bounds (1-50), and preserves custom tables when scaling up", async () => {
    const { clubId } = await createApprovedClub();

    // Schema bounds: rejects 0, 51, fractional counts; accepts 1 and 50
    expect(vaultConfigSchema.safeParse({ activeTableCount: 0 }).success).toBe(false);
    expect(vaultConfigSchema.safeParse({ activeTableCount: 51 }).success).toBe(false);
    expect(vaultConfigSchema.safeParse({ activeTableCount: 5.5 }).success).toBe(false);
    expect(vaultConfigSchema.safeParse({ activeTableCount: 1 }).success).toBe(true);
    expect(vaultConfigSchema.safeParse({ activeTableCount: 50 }).success).toBe(true);

    // Customize Table 1 before scaling up 5 -> 12 -> 50
    await updateTableConfig(clubId, {
      tableId: "table-1",
      name: "Super Table",
      ratePerHr: 360,
    });

    await updateVaultSettings(clubId, {
      activeTableCount: 12,
      ratePerMinutePaisa: rupeesToPaisa(4),
    });
    const snap12 = await getDashboardSnapshot(clubId);
    expect(snap12.tables).toHaveLength(12);
    expect(snap12.tables[0].name).toBe("Super Table");
    expect(snap12.tables[0].effectiveRatePerMinutePaisa).toBe(600);
    expect(snap12.tables[11].name).toBe("Table 12");
    expect(snap12.tables[11].effectiveRatePerMinutePaisa).toBe(400);

    await updateVaultSettings(clubId, {
      activeTableCount: 50,
      ratePerMinutePaisa: rupeesToPaisa(4),
    });
    const snap50 = await getDashboardSnapshot(clubId);
    expect(snap50.tables).toHaveLength(50);
    expect(snap50.tables[0].name).toBe("Super Table");
    expect(snap50.tables[0].effectiveRatePerMinutePaisa).toBe(600);
    expect(snap50.tables[49].name).toBe("Table 50");
    expect(snap50.tables[49].effectiveRatePerMinutePaisa).toBe(400);
  });
});
