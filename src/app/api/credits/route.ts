import { NextResponse } from "next/server";
import { requireClubStaff } from "@/lib/auth";
import { createClubCreditCustomer, listClubCreditCustomers } from "@/lib/house-engine";
import { createCreditCustomerSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const { clubId } = await requireClubStaff();
    const url = new URL(req.url);
    const q = url.searchParams.get("q") || undefined;
    const result = await listClubCreditCustomers(clubId, q);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const { clubId } = await requireClubStaff();
    const body = createCreditCustomerSchema.parse(await req.json());
    const customer = await createClubCreditCustomer(clubId, {
      name: body.name,
      phone: body.phone ?? null,
    });
    return NextResponse.json({ customer, ok: true }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
