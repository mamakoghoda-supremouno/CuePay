import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { updateTableConfig } from "@/lib/house-engine";
import { tableConfigSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export async function PATCH(req: Request) {
  try {
    const { clubId } = await requireClubStaff();
    const body = tableConfigSchema.parse(await req.json());
    const table = await updateTableConfig(clubId, body);
    return NextResponse.json({ table });
  } catch (err) {
    return handleApiError(err);
  }
}
