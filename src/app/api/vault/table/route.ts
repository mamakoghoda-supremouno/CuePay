import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { updateTableConfig, updateTablesBatchConfig } from "@/lib/house-engine";
import { tableBatchConfigSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export async function PATCH(req: Request) {
  try {
    const { clubId } = await requireClubStaff();
    const body = tableBatchConfigSchema.parse(await req.json());
    if ("tables" in body) {
      const tables = await updateTablesBatchConfig(clubId, body.tables);
      return NextResponse.json({ tables });
    }
    const table = await updateTableConfig(clubId, body);
    return NextResponse.json({ table });
  } catch (err) {
    return handleApiError(err);
  }
}
