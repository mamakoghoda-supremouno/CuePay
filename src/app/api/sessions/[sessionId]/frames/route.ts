import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { updateSessionFrames } from "@/lib/house-engine";
import { updateFramesSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  try {
    const { clubId } = await requireClubStaff();
    const { sessionId } = await context.params;
    const body = updateFramesSchema.parse(await req.json());
    const session = await updateSessionFrames(clubId, sessionId, body.framesPlayed);
    return NextResponse.json({ session });
  } catch (err) {
    return handleApiError(err);
  }
}
