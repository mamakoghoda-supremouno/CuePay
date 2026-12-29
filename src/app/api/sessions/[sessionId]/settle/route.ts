import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { settleTablePayment } from "@/lib/house-engine";
import { settlePaymentSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export async function POST(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  try {
    const { account: staff, clubId } = await requireClubStaff();
    const { sessionId } = await context.params;
    const body = settlePaymentSchema.parse(await req.json());
    const result = await settleTablePayment({
      sessionId,
      clubId,
      method: body.method,
      credit:
        body.method === "credit"
          ? {
              customerId: body.creditCustomerId,
              newCustomerName: body.newCustomerName,
              newCustomerPhone: body.newCustomerPhone ?? null,
            }
          : undefined,
      settledBy: {
        id: staff.id,
        fullName: staff.fullName,
        role: staff.role,
      },
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
