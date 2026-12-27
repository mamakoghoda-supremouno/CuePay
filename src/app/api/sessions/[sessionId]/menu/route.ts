import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { updateSessionMenuItems } from "@/lib/house-engine";
import { updateMenuSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  try {
    const { clubId } = await requireClubStaff();
    const { sessionId } = await context.params;
    const body = updateMenuSchema.parse(await req.json());
    const session = await updateSessionMenuItems(clubId, sessionId, body.items);
    return NextResponse.json({ session });
  } catch (err) {
    return handleApiError(err);
  }
}
