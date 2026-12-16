import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    { error: "Persona switching is disabled. Please sign in with your account." },
    { status: 403 }
  );
}
