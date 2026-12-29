import { formatDurationReadable, formatNepalDate, formatNepalDateTime, formatNpr, paisaToRupees } from "@/lib/money";
import { slugify } from "@/lib/utils";
import type { CreditCustomer, CreditLedgerEntry, CreditRepaymentMethod } from "@/lib/types";

function formatRateCompact(paisa: number): string {
  const rs = paisaToRupees(paisa);
  return Number.isInteger(rs) ? String(rs) : rs.toFixed(2);
}

function formatRepaymentMethod(method: CreditRepaymentMethod | null): string {
  switch (method) {
    case "esewa":
      return "eSewa";
    case "khalti":
      return "Khalti";
    case "bank_qr":
      return "Bank / Business QR";
    case "cash":
    default:
      return "Cash";
  }
}

export function formatCreditPlayFeeLine(entry: CreditLedgerEntry): string {
  const typeLabel = entry.mode === "pool" ? "Pool" : "Snooker";
  const isFrame = entry.billingType === "frame";
  if (isFrame) {
    const frames = Math.max(1, entry.framesPlayed ?? 1);
    const rate = entry.ratePerFramePaisa ?? 0;
    return `${typeLabel} Frames (${frames} ${frames === 1 ? "frame" : "frames"} @ NPR ${formatRateCompact(rate)}/frame)`;
  }
  const dur = entry.durationSeconds ?? 0;
  const rate = entry.ratePerMinutePaisa ?? 0;
  return `${typeLabel} Play Time (${formatDurationReadable(dur)} @ NPR ${formatRateCompact(rate)}/min)`;
}

/**
 * Generates and downloads a clean, printable itemized PDF invoice for a single Credit / Khata bill.
 */
export async function downloadCreditBillInvoicePdf(params: {
  clubName: string;
  customer: CreditCustomer;
  entry: CreditLedgerEntry;
}): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);

  const { clubName, customer, entry } = params;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 34, "F");

  doc.setTextColor(134, 239, 172);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("CUEPAY • CREDIT / KHATA INVOICE", 14, 12);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.text(clubName || "CuePay Club", 14, 22);

  doc.setTextColor(203, 213, 225);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`Invoice #${entry.id.slice(0, 14).toUpperCase()}`, pageWidth - 14, 14, { align: "right" });
  doc.text(`${formatNepalDateTime(entry.createdAt)} NPT`, pageWidth - 14, 21, { align: "right" });

  // Customer & Table Info Box
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, 42, pageWidth - 28, 28, 3, 3, "FD");

  doc.setTextColor(100, 116, 139);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("BILLED TO (CREDIT / KHATA)", 18, 49);
  doc.text("TABLE & SESSION DETAILS", pageWidth / 2 + 4, 49);

  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(customer.name, 18, 56);
  const modeLabel = entry.mode === "pool" ? "Pool" : "Snooker";
  doc.text(
    `${entry.tableName || "Table"} (${modeLabel}) • Session #${Math.max(1, entry.sessionNumber || 1)}`,
    pageWidth / 2 + 4,
    56
  );

  doc.setTextColor(71, 85, 105);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(customer.phone ? `Phone: ${customer.phone}` : "Phone: Not provided", 18, 63);
  const authBy = entry.authorizedBy || entry.recordedByName;
  doc.text(
    authBy ? `Authorized By: ${authBy}` : "Status: Added to Khata Ledger",
    pageWidth / 2 + 4,
    63
  );
  if (entry.note) {
    doc.setFontSize(8.5);
    doc.text(`Note: ${entry.note}`, 18, 68.5);
  }

  // Itemized Table Rows (All Menu Items + Table Play Fee)
  const rows: Array<[string, string, string, string]> = [];
  for (const item of entry.menuItems || []) {
    rows.push([
      item.name,
      String(item.qty),
      `Rs. ${formatRateCompact(item.ratePaisa)}`,
      formatNpr(item.amountPaisa),
    ]);
  }

  const playDesc = formatCreditPlayFeeLine(entry);
  const playQty =
    entry.billingType === "frame"
      ? `${Math.max(1, entry.framesPlayed ?? 1)} fr`
      : formatDurationReadable(entry.durationSeconds ?? 0);
  const playRate =
    entry.billingType === "frame"
      ? `Rs. ${formatRateCompact(entry.ratePerFramePaisa ?? 0)}/fr`
      : `Rs. ${formatRateCompact(entry.ratePerMinutePaisa ?? 0)}/m`;

  rows.push([playDesc, playQty, playRate, formatNpr(entry.playFeePaisa)]);

  autoTable(doc, {
    startY: 78,
    head: [["Item / Description", "Qty / Time", "Rate", "Amount (NPR)"]],
    body: rows,
    theme: "grid",
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9,
    },
    bodyStyles: {
      textColor: [15, 23, 42],
      fontSize: 9,
    },
    columnStyles: {
      0: { cellWidth: "auto" },
      1: { halign: "center", cellWidth: 28 },
      2: { halign: "right", cellWidth: 32 },
      3: { halign: "right", fontStyle: "bold", cellWidth: 34 },
    },
    margin: { left: 14, right: 14 },
  });

  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 120;

  // Totals Summary Box (supports both Full Credit & Split Payment breakdown)
  const isSplit = typeof entry.paidNowPaisa === "number" && entry.paidNowPaisa > 0;
  const fullBillPaisa =
    typeof entry.totalBillPaisa === "number" && entry.totalBillPaisa > 0
      ? entry.totalBillPaisa
      : entry.playFeePaisa + entry.menuSubtotalPaisa;

  const boxTop = finalY + 8;
  const boxHeight = isSplit ? 48 : 34;
  doc.setFillColor(254, 243, 199);
  doc.setDrawColor(245, 158, 11);
  doc.roundedRect(pageWidth - 98, boxTop, 84, boxHeight, 3, 3, "FD");

  doc.setTextColor(71, 85, 105);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text("Menu Subtotal:", pageWidth - 94, boxTop + 8);
  doc.text(formatNpr(entry.menuSubtotalPaisa), pageWidth - 18, boxTop + 8, { align: "right" });

  doc.text("Table Play Fee:", pageWidth - 94, boxTop + 15);
  doc.text(formatNpr(entry.playFeePaisa), pageWidth - 18, boxTop + 15, { align: "right" });

  if (isSplit) {
    doc.setFont("helvetica", "bold");
    doc.setTextColor(15, 23, 42);
    doc.text("Total Bill:", pageWidth - 94, boxTop + 22);
    doc.text(formatNpr(fullBillPaisa), pageWidth - 18, boxTop + 22, { align: "right" });

    doc.setTextColor(4, 120, 87);
    doc.text(`Paid Now (${formatRepaymentMethod(entry.paidNowMethod ?? "cash")}):`, pageWidth - 94, boxTop + 29);
    doc.text(`- ${formatNpr(entry.paidNowPaisa!)}`, pageWidth - 18, boxTop + 29, { align: "right" });

    doc.setDrawColor(217, 119, 6);
    doc.line(pageWidth - 94, boxTop + 33, pageWidth - 18, boxTop + 33);

    doc.setTextColor(120, 53, 15);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text("Added to Credit:", pageWidth - 94, boxTop + 42);
    doc.text(formatNpr(entry.amountPaisa), pageWidth - 18, boxTop + 42, { align: "right" });
  } else {
    doc.setDrawColor(217, 119, 6);
    doc.line(pageWidth - 94, boxTop + 19, pageWidth - 18, boxTop + 19);

    doc.setTextColor(120, 53, 15);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.text("Bill Total:", pageWidth - 94, boxTop + 28);
    doc.text(formatNpr(entry.amountPaisa), pageWidth - 18, boxTop + 28, { align: "right" });
  }

  // Current Khata Balance Note
  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text(`Current Total Khata Balance Due: ${formatNpr(customer.balancePaisa)}`, 14, boxTop + 12);
  doc.setTextColor(100, 116, 139);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(`Total Credit Billed: ${formatNpr(customer.totalCreditPaisa)}  •  Total Paid: ${formatNpr(customer.totalPaidPaisa)}`, 14, boxTop + 19);

  // Footer
  doc.setTextColor(148, 163, 184);
  doc.setFontSize(8);
  doc.text(
    "Generated by CuePay — All-purpose app for snooker and pool houses",
    pageWidth / 2,
    285,
    { align: "center" }
  );

  const safeSlug = slugify(customer.name) || "customer";
  const datePart = formatNepalDate(entry.createdAt);
  doc.save(`cuepay-invoice-${safeSlug}-${datePart}.pdf`);
}

/**
 * Generates and downloads a clean, dispute-proof PDF Payment Receipt for a Credit / Khata repayment.
 */
export async function downloadCreditPaymentReceiptPdf(params: {
  clubName: string;
  customer: CreditCustomer;
  entry: CreditLedgerEntry;
}): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);

  const { clubName, customer, entry } = params;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 36, "F");

  doc.setTextColor(134, 239, 172);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("CUEPAY • KHATA PAYMENT RECEIPT", 14, 13);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(19);
  doc.text(clubName || "CuePay Club", 14, 24);

  const receiptRef = entry.id.slice(0, 14).toUpperCase();
  doc.setTextColor(203, 213, 225);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`Receipt #${receiptRef}`, pageWidth - 14, 14, { align: "right" });
  doc.text(`${formatNepalDateTime(entry.createdAt)} NPT`, pageWidth - 14, 22, { align: "right" });

  // Customer & Payment Metadata Box
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, 44, pageWidth - 28, 30, 3, 3, "FD");

  doc.setTextColor(100, 116, 139);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("RECEIVED FROM", 18, 51);
  doc.text("PAYMENT DETAILS", pageWidth / 2 + 4, 51);

  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(customer.name, 18, 59);
  doc.text(`Method: ${formatRepaymentMethod(entry.paymentMethod)}`, pageWidth / 2 + 4, 59);

  doc.setTextColor(71, 85, 105);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(customer.phone ? `Phone: ${customer.phone}` : "Phone: Not provided", 18, 67);
  doc.text(`Reference ID: ${entry.id}`, pageWidth / 2 + 4, 67);

  // Payment Summary Breakdown Table
  const prevBalance =
    typeof entry.previousBalancePaisa === "number"
      ? entry.previousBalancePaisa
      : entry.balanceAfterPaisa + entry.amountPaisa;
  const remainingBalance = entry.balanceAfterPaisa;

  const summaryRows: Array<[string, string]> = [
    ["Previous Due Balance", formatNpr(prevBalance)],
    [`Amount Paid (${formatRepaymentMethod(entry.paymentMethod)})`, `- ${formatNpr(entry.amountPaisa)}`],
    ["Remaining Balance Due", formatNpr(remainingBalance)],
  ];
  if (entry.note) {
    summaryRows.push(["Note / Remarks", entry.note]);
  }

  autoTable(doc, {
    startY: 82,
    head: [["Description", "Amount / Details"]],
    body: summaryRows,
    theme: "grid",
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 10,
    },
    bodyStyles: {
      textColor: [15, 23, 42],
      fontSize: 10.5,
      cellPadding: 4,
    },
    didParseCell: (hookData) => {
      if (hookData.section === "body" && hookData.row.index === 1) {
        hookData.cell.styles.textColor = [4, 120, 87];
        hookData.cell.styles.fontStyle = "bold";
      }
      if (hookData.section === "body" && hookData.row.index === 2) {
        hookData.cell.styles.fillColor = [254, 243, 199];
        hookData.cell.styles.textColor = [120, 53, 15];
        hookData.cell.styles.fontStyle = "bold";
      }
    },
    columnStyles: {
      0: { cellWidth: "auto" },
      1: { halign: "right", cellWidth: 68 },
    },
    margin: { left: 14, right: 14 },
  });

  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 140;

  // Dispute-Proof Authorization Box
  const authTop = finalY + 12;
  doc.setDrawColor(16, 185, 129);
  doc.setFillColor(236, 253, 245);
  doc.roundedRect(14, authTop, pageWidth - 28, 28, 3, 3, "FD");

  doc.setTextColor(4, 120, 87);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.text("AUTHORIZED / RECORDED BY", 18, authTop + 8);

  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(
    entry.authorizedBy || entry.recordedByName || clubName || "Club Manager",
    18,
    authTop + 16
  );

  doc.setTextColor(71, 85, 105);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(
    `Verified payment of ${formatNpr(entry.amountPaisa)} recorded on ${formatNepalDateTime(entry.createdAt)} NPT.`,
    18,
    authTop + 23
  );

  // Footer
  doc.setTextColor(148, 163, 184);
  doc.setFontSize(8);
  doc.text(
    "Generated by CuePay — Official Khata Payment Receipt",
    pageWidth / 2,
    285,
    { align: "center" }
  );

  const safeSlug = slugify(customer.name) || "customer";
  const datePart = formatNepalDate(entry.createdAt);
  doc.save(`cuepay-receipt-${safeSlug}-${datePart}.pdf`);
}

/**
 * Generates and downloads a full Customer Credit / Khata Statement PDF covering all bills & repayments.
 */
export async function downloadCustomerStatementPdf(params: {
  clubName: string;
  customer: CreditCustomer;
  entries: CreditLedgerEntry[];
}): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);

  const { clubName, customer, entries } = params;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 34, "F");

  doc.setTextColor(134, 239, 172);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("CUEPAY • CUSTOMER KHATA / CREDIT STATEMENT", 14, 12);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.text(clubName || "CuePay Club", 14, 22);

  doc.setTextColor(203, 213, 225);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`Generated: ${formatNepalDateTime(new Date())} NPT`, pageWidth - 14, 18, { align: "right" });

  // Customer & Summary Cards
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, 42, pageWidth - 28, 30, 3, 3, "FD");

  doc.setTextColor(100, 116, 139);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("CUSTOMER ACCOUNT", 18, 49);
  doc.text("TOTAL BILLED", pageWidth - 102, 49);
  doc.text("TOTAL PAID", pageWidth - 66, 49);
  doc.text("PENDING DUE", pageWidth - 18, 49, { align: "right" });

  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(customer.name, 18, 57);
  doc.setFontSize(10);
  doc.text(formatNpr(customer.totalCreditPaisa), pageWidth - 102, 57);
  doc.setTextColor(4, 120, 87);
  doc.text(formatNpr(customer.totalPaidPaisa), pageWidth - 66, 57);
  doc.setTextColor(180, 83, 9);
  doc.setFontSize(12);
  doc.text(formatNpr(customer.balancePaisa), pageWidth - 18, 57, { align: "right" });

  doc.setTextColor(71, 85, 105);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(customer.phone ? `Phone: ${customer.phone}` : "Phone: Not provided", 18, 65);
  doc.text(`${entries.length} ledger ${entries.length === 1 ? "entry" : "entries"}`, pageWidth - 18, 65, {
    align: "right",
  });

  // Sort chronological (oldest -> newest) for running statement clarity
  const chronological = [...entries].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  const tableRows: Array<[string, string, string, string, string, string]> = chronological.map((e) => {
    const dateStr = formatNepalDateTime(e.createdAt);
    if (e.type === "payment") {
      const details = [
        `Payment received (${formatRepaymentMethod(e.paymentMethod)})`,
        e.note ? `Note: ${e.note}` : null,
      ]
        .filter(Boolean)
        .join("\n");
      return [
        dateStr,
        "Payment",
        details,
        "—",
        formatNpr(e.amountPaisa),
        formatNpr(e.balanceAfterPaisa),
      ];
    }

    const modeLabel = e.mode === "pool" ? "Pool" : "Snooker";
    const lines: string[] = [
      `${e.tableName || "Table"} (${modeLabel}) • Session #${Math.max(1, e.sessionNumber || 1)}`,
      `${formatCreditPlayFeeLine(e)} = ${formatNpr(e.playFeePaisa)}`,
    ];
    if (e.menuItems && e.menuItems.length > 0) {
      const menuSummary = e.menuItems
        .map((m) => `${m.name} ×${m.qty} (${formatNpr(m.amountPaisa)})`)
        .join(", ");
      lines.push(`Menu: ${menuSummary}`);
    }
    if (typeof e.paidNowPaisa === "number" && e.paidNowPaisa > 0) {
      const totalBill = e.totalBillPaisa ?? e.playFeePaisa + e.menuSubtotalPaisa;
      lines.push(
        `Split: Total ${formatNpr(totalBill)} • Paid Now ${formatNpr(e.paidNowPaisa)} (${formatRepaymentMethod(e.paidNowMethod ?? "cash")}) • Added to Credit ${formatNpr(e.amountPaisa)}`
      );
    }

    return [
      dateStr,
      "Credit Bill",
      lines.join("\n"),
      formatNpr(e.amountPaisa),
      "—",
      formatNpr(e.balanceAfterPaisa),
    ];
  });

  autoTable(doc, {
    startY: 80,
    head: [["Date & Time (NPT)", "Type", "Bill / Payment Details", "Credit (+)", "Paid (-)", "Balance"]],
    body: tableRows.length > 0 ? tableRows : [["—", "—", "No credit bills or payments recorded yet.", "—", "—", formatNpr(0)]],
    theme: "grid",
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5,
    },
    bodyStyles: {
      textColor: [15, 23, 42],
      fontSize: 8,
      cellPadding: 2.5,
    },
    columnStyles: {
      0: { cellWidth: 32 },
      1: { cellWidth: 20, fontStyle: "bold" },
      2: { cellWidth: "auto" },
      3: { cellWidth: 24, halign: "right" },
      4: { cellWidth: 24, halign: "right" },
      5: { cellWidth: 25, halign: "right", fontStyle: "bold" },
    },
    margin: { left: 14, right: 14 },
  });

  doc.setTextColor(148, 163, 184);
  doc.setFontSize(8);
  doc.text(
    "Generated by CuePay — All-purpose app for snooker and pool houses",
    pageWidth / 2,
    285,
    { align: "center" }
  );

  const safeSlug = slugify(customer.name) || "customer";
  const datePart = formatNepalDate(new Date());
  doc.save(`cuepay-statement-${safeSlug}-${datePart}.pdf`);
}
