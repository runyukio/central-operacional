import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { canAccessAdsCapacity } from "../../lib/ads-capacity-permissions";
import { canAccessAdsStaffCoverage, canAccessPerformance } from "../../lib/permissions";

test("Necessidade opens on STAFF and offers Agents and ADS only to authorized ADMIN users", () => {
  const source = readFileSync(new URL("./staff-coverage-page.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../../app/(app)/staff-cobertura/page.tsx", import.meta.url), "utf8");
  assert.match(route, /const isAdmin = normalizeAccessRole\(session\?\.user\?\.role\) === "ADMIN"/);
  assert.match(route, /canViewAgents=\{isAdmin\}/);
  assert.match(route, /canPlanAds=\{isAdmin && canAccessAdsCapacity/);
  assert.match(source, /useState<CoverageView>\("STAFF"\)/);
  assert.match(source, /if \(canViewAgents\) visibleCoverageViews\.unshift\("AGENTS"\)/);
  assert.match(source, /if \(canPlanAds\) visibleCoverageViews\.push\("ADS"\)/);
  assert.match(source, /visibleCoverageViews\.map/);
  assert.match(source, /if \(view === "AGENTS"\) void loadCoverage\(\)/);
});

test("ADS retains its existing API permissions", () => {
  for (const role of ["ADMIN", "WFM", "GESTOR", "SUPERVISOR", "POC", "COLABORADOR", "RH", "FINANCEIRO", "CLIENT", "GLOBAL"]) {
    const user = { role, status: "ACTIVE" };
    assert.equal(canAccessAdsCapacity(user), canAccessAdsStaffCoverage(user) && canAccessPerformance(user), role);
    assert.equal(canAccessAdsCapacity({ ...user, status: "INACTIVE" }), false, role);
  }
});
