import { EQUIPMENT_DISABLED_MESSAGE, EQUIPMENT_ENABLED } from "./equipment-feature";
import { FORECAST_ENABLED } from "./forecast-feature";

// Keep old bookmarks and cached clients from reaching removed feature endpoints.
const retiredFeaturePaths = ["/campanha", "/api/campaigns/raffle"];
const equipmentFeaturePaths = ["/equipamentos", "/api/equipment", "/api/equipment-tickets"];

function matchesFeaturePaths(pathname: string, paths: string[]) {
  return paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

export function isRetiredFeaturePath(pathname: string) {
  return matchesFeaturePaths(pathname, retiredFeaturePaths);
}

export function getDisabledFeatureMessage(pathname: string) {
  if (isRetiredFeaturePath(pathname)) return "A Rifa foi encerrada e removida do site.";
  if (!FORECAST_ENABLED && pathname === "/api/performance/forecast") return "O Forecast está desativado.";
  if (!EQUIPMENT_ENABLED && matchesFeaturePaths(pathname, equipmentFeaturePaths)) return EQUIPMENT_DISABLED_MESSAGE;
  return null;
}
