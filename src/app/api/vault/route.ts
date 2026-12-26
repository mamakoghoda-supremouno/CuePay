import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { getDashboardSnapshot, updateVaultSettings } from "@/lib/house-engine";
import { generateQrDataUrl } from "@/lib/qr";
import { vaultConfigSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { clubId } = await requireClubStaff();
    const snap = await getDashboardSnapshot(clubId);
    const tablesWithQr = await Promise.all(
      snap.tables.map(async (t) => {
        const autoQrDataUrl = await generateQrDataUrl(t.qrFullUrl, 360);
        return {
          ...t,
          autoQrDataUrl,
          displayQrDataUrl: t.customQrImage || autoQrDataUrl,
        };
      })
    );
    return NextResponse.json({
      baseUrl: snap.baseUrl,
      config: snap.config,
      tables: tablesWithQr,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const { clubId } = await requireClubStaff();
    const body = vaultConfigSchema.parse(await req.json());
    const config = await updateVaultSettings(clubId, body);
    const snap = await getDashboardSnapshot(clubId);
    return NextResponse.json({
      baseUrl: snap.baseUrl,
      config,
      tables: snap.tables,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
