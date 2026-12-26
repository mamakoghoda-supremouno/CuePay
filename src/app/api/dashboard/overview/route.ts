import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { getDashboardSnapshot } from "@/lib/house-engine";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { clubId } = await requireClubStaff();
    const snapshot = await getDashboardSnapshot(clubId);
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}
