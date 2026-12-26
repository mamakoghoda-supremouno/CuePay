import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { getDashboardSnapshot, updateTableConfig, updateTablesBatchConfig } from "@/lib/house-engine";
import { tableBatchConfigSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request) {
  try {
    const { clubId } = await requireClubStaff();
    const body = tableBatchConfigSchema.parse(await req.json());
    if ("tables" in body) {
      const updatedTables = await updateTablesBatchConfig(clubId, body.tables);
      const snap = await getDashboardSnapshot(clubId);
      return NextResponse.json({
        updatedTables,
        config: snap.config,
        tables: snap.tables,
      });
    }
    const table = await updateTableConfig(clubId, body);
    const snap = await getDashboardSnapshot(clubId);
    return NextResponse.json({
      table,
      config: snap.config,
      tables: snap.tables,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
