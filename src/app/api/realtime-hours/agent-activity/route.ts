import { NextResponse } from "next/server";

import { validateRealtimeHoursAgentToken } from "@/lib/realtime-hours-agent-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const tokenValidation = validateRealtimeHoursAgentToken(request.headers.get("authorization"));
  if ("error" in tokenValidation) {
    return NextResponse.json(
      { success: false, error: tokenValidation.error, message: tokenValidation.error },
      { status: tokenValidation.status }
    );
  }

  // Older workstation agents retire their queued item on a successful JSON acknowledgement.
  return NextResponse.json({ success: true, enabled: false, discarded: true });
}

export const POST = GET;
