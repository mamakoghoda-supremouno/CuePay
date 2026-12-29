import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { addClubExpense, getClubExpensesAndPnl } from "@/lib/house-engine";
import { rupeesToPaisa } from "@/lib/money";
import { createExpenseSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";
import type { ExpensePeriod } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const { clubId } = await requireClubStaff();
    const url = new URL(req.url);
    const rawPeriod = url.searchParams.get("period");
    const period: ExpensePeriod =
      rawPeriod === "week" || rawPeriod === "month" ? rawPeriod : "today";
    const result = await getClubExpensesAndPnl(clubId, period);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const { account: staff, clubId } = await requireClubStaff();
    const body = createExpenseSchema.parse(await req.json());
    const amountPaisa =
      typeof body.amountPaisa === "number"
        ? body.amountPaisa
        : rupeesToPaisa(body.amountRupees ?? 0);

    const expense = await addClubExpense(clubId, {
      category: body.category,
      item: body.item || "",
      amountPaisa,
      expenseDate: body.expenseDate,
      recordedBy: {
        id: staff.id,
        fullName: staff.fullName,
        role: staff.role,
      },
    });
    return NextResponse.json({ expense, ok: true }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
