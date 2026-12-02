import assert from "node:assert/strict";
import test from "node:test";
import { GET as adsBacklog } from "../app/api/cron/ads-backlog-hourly-report/route";
import { GET as adsAlerts } from "../app/api/cron/ads-operational-alerts/route";
import { GET as refreshCec } from "../app/api/cron/realtime-cec/route";
import { GET as cycleMonitor } from "../app/api/cron/realtime-cycle-monitor/route";
import { GET as videoAlerts } from "../app/api/cron/video-comments-operational-alerts/route";
import { POST as importCec } from "../app/api/realtime/cec/import/route";
import { POST as importKap } from "../app/api/realtime/import/route";

test("KAP and CEC reject uploads before reading their payloads", async () => {
  for (const [path, handler] of [
    ["/api/realtime/import", importKap],
    ["/api/realtime/cec/import", importCec]
  ] as const) {
    const request = new Request(new URL(path, "https://example.test"), {
      method: "POST",
      headers: { authorization: "Bearer test-only" },
      body: "unused"
    });
    const response = await handler(request);
    assert.equal(response.status, 410, path);
    const result = await response.json();
    assert.equal(result.success, false, path);
    assert.equal(result.disabled, true, path);
    assert.equal(request.bodyUsed, false, path);
  }
});

test("the scheduled CEC refresh and live Real Time reports return disabled", async () => {
  const previousSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-only";
  try {
    for (const [path, handler] of [
      ["/api/cron/realtime-cec", refreshCec],
      ["/api/cron/realtime-cycle-monitor", cycleMonitor],
      ["/api/cron/ads-operational-alerts", adsAlerts],
      ["/api/cron/video-comments-operational-alerts", videoAlerts],
      ["/api/cron/ads-backlog-hourly-report", adsBacklog]
    ] as const) {
      const request = new Request(new URL(path, "https://example.test"), {
        headers: { authorization: "Bearer test-only" }
      });
      const response = await handler(request);
      assert.equal(response.status, 200, path);
      const result = await response.json();
      if (handler === refreshCec) {
        assert.equal(result.disabled, true, path);
        assert.equal(result.refreshed, false, path);
      } else {
        assert.equal(result.status, "disabled", path);
      }
    }
  } finally {
    if (previousSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previousSecret;
  }
});
