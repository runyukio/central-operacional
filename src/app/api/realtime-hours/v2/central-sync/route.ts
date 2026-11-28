export async function POST() {
  return Response.json({ success: true, enabled: false, records: 0, nextCursor: null });
}
