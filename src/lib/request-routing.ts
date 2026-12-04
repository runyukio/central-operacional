/** Only the generic WFM request bypasses the supervisor approval stage. */
export function isDirectWfmRequest(type: string) {
  return type.trim().toUpperCase() === "WFM";
}

export const pairedSwapDecisionStages = ["PARTNER", "SUPERVISOR", "WFM"] as const;
export type PairedSwapDecisionStage = (typeof pairedSwapDecisionStages)[number];

/** Administrative decisions are available before final approval and before any application. */
export function canAdminDecideRequest(role: string, status: string, payload: Record<string, unknown> | null = null) {
  if (role !== "ADMIN" || !["ABERTO", "EM_ANALISE", "AGUARDANDO_APROVACAO", "AJUSTE_SOLICITADO", "Aberto", "Em análise"].includes(status)) return false;
  return payload?.stage !== "DONE" && payload?.scheduleApplicationStatus !== "APPLIED" && !payload?.scheduleAppliedAt
    && payload?.shiftChangeApplicationStatus !== "APPLIED" && !payload?.shiftChangeAppliedAt
    && payload?.monthlyAdvanceApplicationStatus !== "APPLIED";
}
