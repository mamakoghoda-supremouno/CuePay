import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthError } from "@/lib/auth";
import { HouseEngineError } from "@/lib/house-engine";

export function handleApiError(err: unknown) {
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: err.issues[0]?.message || "Invalid request data",
        details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 }
    );
  }
  if (err instanceof AuthError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        ...(err.meta || {}),
      },
      { status: err.status }
    );
  }
  if (err instanceof HouseEngineError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  console.error("[CuePay API Error]", err);
  return NextResponse.json({ error: message }, { status: 500 });
}
