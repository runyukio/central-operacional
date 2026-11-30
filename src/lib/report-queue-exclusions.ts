// Source rows remain available for import reconciliation.
export const EXCLUDED_REPORT_QUEUE_IDS = ["10215", "9704"] as const;

const excluded = new Set<string>(EXCLUDED_REPORT_QUEUE_IDS);

export function isExcludedReportQueue(queueId?: string | null) {
  return excluded.has(queueId?.trim() ?? "");
}
