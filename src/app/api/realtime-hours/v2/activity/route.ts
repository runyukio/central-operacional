import { parseJsonText, readRequestTextWithLimit } from "@/lib/realtime-hours-v2/request";

export const runtime = "edge";

// Installed clients require the exact record count to retire a queued batch.
// No device lookup, nonce write, storage or forwarding is needed for a discard.
export async function POST(request: Request) {
  const body = await readRequestTextWithLimit(request, 512 * 1024);
  if (!body.ok) return Response.json({ success: false }, { status: body.status });
  const json = parseJsonText(body.text);
  const value = json.ok ? json.value : null;
  if (!value || typeof value !== "object" || !("records" in value) || !Array.isArray(value.records)) {
    return Response.json({ success: false }, { status: 400 });
  }
  return Response.json({ success: true, discarded: true, recordsProcessed: value.records.length, rowsAffected: 0 });
}
