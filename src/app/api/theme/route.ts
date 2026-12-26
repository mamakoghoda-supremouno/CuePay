import { NextResponse } from "next/server";
import { getAuthenticatedAccount, getAuthenticatedClubStaff } from "@/lib/auth";
import { updateClubThemeMode } from "@/lib/house-engine";
import { themeSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export async function PATCH(req: Request) {
  try {
    const account = await getAuthenticatedAccount();
    if (!account) {
      return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    }
    const body = themeSchema.parse(await req.json());
    const staff = await getAuthenticatedClubStaff();
    if (staff) {
      const config = await updateClubThemeMode(staff.clubId, body.theme);
      return NextResponse.json({ theme: config.theme });
    }
    // Owner panel stores theme client-side without touching any club record
    return NextResponse.json({ theme: body.theme });
  } catch (err) {
    return handleApiError(err);
  }
}
