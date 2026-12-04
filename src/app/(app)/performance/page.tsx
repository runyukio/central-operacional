import { getServerSession } from "next-auth";

import { PerformanceAutomationPage, PerformanceRestrictedPage } from "@/components/performance-automation-page";
import { normalizeAccessRole } from "@/lib/access-control";
import { authOptions } from "@/lib/auth-options";
import { canAccessPerformance } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function PerformanceRoute() {
  const session = await getServerSession(authOptions);

  if (!canAccessPerformance({ role: session?.user?.role, status: "ACTIVE" })) {
    return <PerformanceRestrictedPage />;
  }

  return <PerformanceAutomationPage canViewForecast={normalizeAccessRole(session?.user?.role) === "ADMIN"} />;
}
