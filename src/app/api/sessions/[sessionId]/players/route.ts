import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { updateSessionPlayerCount } from "@/lib/house-engine";
import { updatePlayersSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  try {
    const { clubId } = await requireClubStaff();
    const { sessionId } = await context.params;
    const body = updatePlayersSchema.parse(await req.json());
    const session = await updateSessionPlayerCount(clubId, sessionId, body.playerCount);
    return NextResponse.json({ session });
  } catch (err) {
    return handleApiError(err);
  }
}
