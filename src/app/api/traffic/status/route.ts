import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api/auth";
import { isConfigured } from "@/lib/env";

/** GET /api/traffic/status — whether live traffic is available, without exposing any key. */
export async function GET() {
  const auth = await withAuth();
  if (auth.error) return auth.error;
  return NextResponse.json({ enabled: isConfigured("TOMTOM_API_KEY") });
}
