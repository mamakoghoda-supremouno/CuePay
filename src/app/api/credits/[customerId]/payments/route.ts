import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { recordClubCreditPayment } from "@/lib/house-engine";
import { rupeesToPaisa } from "@/lib/money";
import { recordCreditPaymentSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export async function POST(
  req: Request,
  context: { params: Promise<{ customerId: string }> }
) {
  try {
    const { account: staff, clubId } = await requireClubStaff();
    const { customerId } = await context.params;
    const body = recordCreditPaymentSchema.parse(await req.json());
    const amountPaisa =
      typeof body.amountPaisa === "number"
        ? body.amountPaisa
        : rupeesToPaisa(body.amountRupees ?? 0);

    const result = await recordClubCreditPayment({
      clubId,
      customerId,
      amountPaisa,
      paymentMethod: body.paymentMethod,
      note: body.note ?? null,
      recordedBy: {
        id: staff.id,
        fullName: staff.fullName,
        role: staff.role,
      },
    });
    return NextResponse.json({ ...result, ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
