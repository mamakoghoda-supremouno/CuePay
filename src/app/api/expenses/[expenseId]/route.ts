import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { removeClubExpense } from "@/lib/house-engine";
import { handleApiError } from "@/lib/api-helpers";

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ expenseId: string }> }
) {
  try {
    const { clubId } = await requireClubStaff();
    const { expenseId } = await context.params;
    await removeClubExpense(clubId, expenseId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
