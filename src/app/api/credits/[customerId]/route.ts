import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { getClubCreditLedger } from "@/lib/house-engine";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ customerId: string }> }
) {
  try {
    const { clubId } = await requireClubStaff();
    const { customerId } = await context.params;
    const result = await getClubCreditLedger(clubId, customerId);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
