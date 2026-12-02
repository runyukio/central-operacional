import { NextResponse } from "next/server";

import { getApiActor } from "@/lib/api-actor";
import { canAccessRealTime } from "@/lib/permissions";
import { importRealtimeCecSnapshot } from "@/lib/realtime-cec-service";
import { REALTIME_ENABLED, REALTIME_IMPORT_DISABLED_MESSAGE } from "@/lib/realtime-feature";
import { validateRealtimeImportToken } from "@/lib/realtime-service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!REALTIME_ENABLED) {
    return NextResponse.json({
      success: false,
      disabled: true,
      error: REALTIME_IMPORT_DISABLED_MESSAGE,
      message: REALTIME_IMPORT_DISABLED_MESSAGE
    }, { status: 410 });
  }

  const authorization = request.headers.get("authorization");
  if (authorization) {
    const tokenValidation = validateRealtimeImportToken(authorization);
    if ("error" in tokenValidation) {
      return NextResponse.json({ success: false, error: tokenValidation.error, message: tokenValidation.error }, { status: tokenValidation.status });
    }
  } else {
    const actor = await getApiActor();
    if (!canAccessRealTime({ role: actor.role, email: actor.email, name: actor.name, roleTitle: actor.roleTitle, jobTitle: actor.jobTitle, skill: actor.skill, status: "ACTIVE" })) {
      return NextResponse.json({ success: false, error: "Você não tem permissão para importar CEC.", message: "Você não tem permissão para importar CEC." }, { status: 403 });
    }
  }

  try {
    const body = await request.json();
    const result = await importRealtimeCecSnapshot({
      cycleDownload: String(body?.cycleDownload ?? ""),
      fileName: String(body?.fileName ?? "cec_cpd_hourly.csv"),
      source: typeof body?.source === "string" ? body.source : "freshdesk-cec-cpd-hourly",
      generatedDate: typeof body?.generatedDate === "string" ? body.generatedDate : null,
      tickets: Array.isArray(body?.tickets) ? body.tickets : [],
      rawText: typeof body?.rawText === "string" ? body.rawText : ""
    });
    if ("error" in result) {
      return NextResponse.json({ success: false, error: result.error, message: result.error }, { status: result.status ?? 400 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("[realtime/cec/import] erro inesperado", error);
    return NextResponse.json({ success: false, error: "Não foi possível importar o snapshot CEC.", message: "Não foi possível importar o snapshot CEC." }, { status: 500 });
  }
}
