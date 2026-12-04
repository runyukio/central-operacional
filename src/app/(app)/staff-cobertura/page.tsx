import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";

import { StaffCoveragePage } from "@/components/modules/staff-coverage-page";
import { normalizeAccessRole } from "@/lib/access-control";
import { canAccessAdsCapacity } from "@/lib/ads-capacity-permissions";
import { authOptions } from "@/lib/auth-options";
import { canAccessStaffCoverage } from "@/lib/permissions";

export default async function StaffCoberturaRoute() {
  const session = await getServerSession(authOptions);
  if (!canAccessStaffCoverage({ role: session?.user?.role, email: session?.user?.email, name: session?.user?.name, status: "ACTIVE" })) {
    redirect("/central-operacional");
  }
  const isAdmin = normalizeAccessRole(session?.user?.role) === "ADMIN";
  return <StaffCoveragePage
    canViewAgents={isAdmin}
    canPlanAds={isAdmin && canAccessAdsCapacity({ ...session?.user, status: "ACTIVE" })}
  />;
}
