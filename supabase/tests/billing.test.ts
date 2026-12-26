import { describe, expect, it } from "vitest";
import {
  calculatePayAsYouGoBill,
  hourlyToPerMinutePaisa,
  perMinuteToHourlyPaisa,
} from "@/lib/billing";
import { formatNpr, rupeesToPaisa } from "@/lib/money";

describe("CuePay Pay-As-You-Go Billing Engine (No Minimum Fee)", () => {
  const rate5PerMin = rupeesToPaisa(5); // 500 paisa/min = Rs. 300/hr

  it("syncs rate per minute and rate per hour accurately", () => {
    expect(perMinuteToHourlyPaisa(500)).toBe(30000); // Rs. 5/min -> Rs. 300/hr
    expect(hourlyToPerMinutePaisa(30000)).toBe(500); // Rs. 300/hr -> Rs. 5/min
  });

  it("bills strictly pay-as-you-go from minute 1 with NO Rs. 100 minimum charge", () => {
    const oneMin = calculatePayAsYouGoBill({ ratePerMinutePaisa: rate5PerMin }, 45);
    expect(oneMin.billableMinutes).toBe(1);
    expect(oneMin.totalPaisa).toBe(500); // Rs. 5, NOT Rs. 100
    expect(formatNpr(oneMin.totalPaisa)).toBe("Rs. 5");

    const tenMins = calculatePayAsYouGoBill({ ratePerMinutePaisa: rate5PerMin }, 10 * 60);
    expect(tenMins.totalPaisa).toBe(5000); // Rs. 50
    expect(formatNpr(tenMins.totalPaisa)).toBe("Rs. 50");
  });

  it("bills 95 minutes at Rs. 5/min (Rs. 300/hr) = Rs. 475", () => {
    const bill = calculatePayAsYouGoBill({ ratePerMinutePaisa: rate5PerMin }, 95 * 60);
    expect(bill.billableMinutes).toBe(95);
    expect(bill.totalPaisa).toBe(47500);
    expect(formatNpr(bill.totalPaisa)).toBe("Rs. 475");
  });

  it("supports flat lump sum / custom package override", () => {
    const bill = calculatePayAsYouGoBill(
      {
        ratePerMinutePaisa: rate5PerMin,
        lumpSumPaisa: 25000, // Rs. 250 flat 1-hr package
        lumpSumLabel: "1 Hr Special",
      },
      60 * 60
    );
    expect(bill.isLumpSum).toBe(true);
    expect(bill.totalPaisa).toBe(25000);
    expect(formatNpr(bill.totalPaisa)).toBe("Rs. 250");
  });

  it("applies instant fixed and percentage discounts safely without going negative", () => {
    const bill = calculatePayAsYouGoBill(
      {
        ratePerMinutePaisa: rate5PerMin,
        discountPercent: 10,
        discountPaisa: 5000, // Rs. 50 off
      },
      60 * 60 // Rs. 300 -> 10% (Rs. 30) + Rs. 50 = Rs. 80 off -> Rs. 220
    );
    expect(bill.discountPaisa).toBe(8000);
    expect(bill.totalPaisa).toBe(22000);

    const hugeDiscount = calculatePayAsYouGoBill(
      {
        ratePerMinutePaisa: rate5PerMin,
        discountPaisa: 999900,
      },
      5 * 60
    );
    expect(hugeDiscount.totalPaisa).toBe(0);
  });
});
