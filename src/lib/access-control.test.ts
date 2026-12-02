import assert from "node:assert/strict";
import test from "node:test";

import { allAppRoles, normalizeAccessRole, roleHasCapability } from "@/lib/access-control";
import { canAccessBilling, canManageBilling, canManageBillingPaymentStatus } from "@/lib/billing-permissions";
import { canAccessFinanceiro } from "@/lib/financeiro-permissions";
import { canAccessPathForRole, getNavItems, getNavSections } from "@/lib/navigation";
import {
  canAccessAnonymousFeedback,
  canAccessOwnPerformance,
  canAccessPerformance,
  canAccessRealTime,
  canAccessWorkSessionMonitoring,
  canAdminOverrideWorkflowScheduleStatus,
  canAutoUpdateAdsRequirement,
  canEditSchedule,
  canExportAnonymousFeedback,
  canImportPerformance,
  canManageAnonymousFeedback,
  canViewAnonymousFeedbackAdmin,
  canViewEmployeeProfileBillingPreview
} from "@/lib/permissions";

test("Gestor, Coordenador e Gerente acessam a gestão do Feedback Anônimo", () => {
  for (const role of ["GESTOR", "COORDENADOR", "GERENTE", "MANAGEMENT", "MANAGER"]) {
    const user = { role, email: "gestor@example.test", status: "ACTIVE" };
    assert.equal(canAccessAnonymousFeedback(user), true, role);
    assert.equal(canViewAnonymousFeedbackAdmin(user), true, role);
    assert.equal(canManageAnonymousFeedback(user), true, role);
    assert.equal(canExportAnonymousFeedback(user), true, role);
    assert.equal(getNavItems(user).some((item) => item.href === "/feedback-anonimo"), true, role);
    assert.equal(canAccessPathForRole("/feedback-anonimo", user), true, role);
    const inactive = { ...user, status: "INACTIVE" };
    assert.equal(canAccessAnonymousFeedback(inactive), false, role);
    assert.equal(canViewAnonymousFeedbackAdmin(inactive), false, role);
    assert.equal(canManageAnonymousFeedback(inactive), false, role);
    assert.equal(canExportAnonymousFeedback(inactive), false, role);
  }
});

test("a gestão do Feedback Anônimo permanece restrita aos perfis autorizados", () => {
  for (const role of allAppRoles) {
    const user = { role, email: "user@example.test", status: "ACTIVE" };
    const allowed = ["ADMIN", "GESTOR", "COORDENADOR", "GERENTE", "RH", "FINANCEIRO"].includes(role);
    assert.equal(canViewAnonymousFeedbackAdmin(user), allowed, role);
    assert.equal(canManageAnonymousFeedback(user), allowed, role);
    assert.equal(canExportAnonymousFeedback(user), allowed, role);
  }
});

test("prévia de invoice no perfil fica disponível ao próprio parceiro, a ADMIN para todos e a supervisor somente para agentes", () => {
  assert.equal(canViewEmployeeProfileBillingPreview({
    viewer: { role: "COLABORADOR", status: "ACTIVE" },
    target: { roleTitle: "Agente" },
    viewerEmployeeId: "employee-own",
    targetEmployeeId: "employee-own"
  }), true);
  assert.equal(canViewEmployeeProfileBillingPreview({
    viewer: { role: "SUPERVISOR", status: "ACTIVE" },
    target: { roleTitle: "Agente" },
    viewerEmployeeId: "employee-supervisor",
    targetEmployeeId: "employee-agent"
  }), true);
  for (const target of [
    { roleTitle: "Agente", role: "COLABORADOR" },
    { roleTitle: "Supervisor", role: "SUPERVISOR" },
    { roleTitle: "WFM", role: "WFM" },
    { roleTitle: "Financeiro", role: "FINANCEIRO" }
  ]) {
    assert.equal(canViewEmployeeProfileBillingPreview({
      viewer: { role: "ADMIN", status: "ACTIVE" },
      target,
      viewerEmployeeId: "employee-admin",
      targetEmployeeId: `employee-${target.role}`
    }), true, target.role);
  }
  for (const roleTitle of ["Supervisor", "WFM", "Qualidade", "Financeiro", "RTA"]) {
    assert.equal(canViewEmployeeProfileBillingPreview({
      viewer: { role: "SUPERVISOR", status: "ACTIVE" },
      target: { roleTitle },
      viewerEmployeeId: "employee-supervisor",
      targetEmployeeId: `employee-${roleTitle}`
    }), false, roleTitle);
  }
  assert.equal(canViewEmployeeProfileBillingPreview({
    viewer: { role: "WFM", status: "ACTIVE" },
    target: { roleTitle: "Agente" },
    viewerEmployeeId: "employee-staff",
    targetEmployeeId: "employee-agent"
  }), false);
  assert.equal(canViewEmployeeProfileBillingPreview({
    viewer: { role: "SUPERVISOR", status: "ACTIVE" },
    target: { roleTitle: "Agente", role: "WFM" },
    viewerEmployeeId: "employee-supervisor",
    targetEmployeeId: "employee-staff"
  }), false);
  assert.equal(canViewEmployeeProfileBillingPreview({
    viewer: { role: "SUPERVISOR", status: "INACTIVE" },
    target: { roleTitle: "Agente" },
    viewerEmployeeId: "employee-supervisor",
    targetEmployeeId: "employee-agent"
  }), false);
});

test("Rifa removida não aparece no menu nem permite acesso direto por qualquer perfil", () => {
  for (const role of allAppRoles) {
    for (const lob of ["ADS", "PROJECT", "CEC", ""]) {
      const user = { role, lob, roleTitle: "Agente", status: "ACTIVE" };
      assert.equal(getNavItems(user).some((item) => item.href.startsWith("/campanha")), false);
      assert.equal(getNavSections(user).some((section) => section.label === "Campanha"), false);
      for (const path of ["/campanha", "/campanha/agente", "/campanha/staff", "/api/campaigns/raffle", "/api/campaigns/raffle/export"]) {
        assert.equal(canAccessPathForRole(path, user), false, `${role}: ${path}`);
      }
    }
  }
});

test("Real Time e Meu Real Time ficam ocultos e sem acesso direto para todos os perfis", () => {
  for (const role of allAppRoles) {
    const user = { role, lob: "ADS", roleTitle: "Agente", status: "ACTIVE" };
    const items = getNavSections(user).flatMap((section) => section.items);
    for (const href of ["/real-time", "/meu-real-time"]) {
      assert.equal(items.some((item) => item.href === href), false, `${role}: ${href}`);
      assert.equal(canAccessPathForRole(href, user), false, `${role}: ${href}`);
      assert.equal(canAccessPathForRole(`${href}/qualquer`, user), false, `${role}: ${href}/qualquer`);
    }
  }

  const admin = { role: "ADMIN", status: "ACTIVE" };
  for (const href of ["/captura-horas", "/performance"]) {
    assert.equal(getNavItems(admin).some((item) => item.href === href), true, href);
    assert.equal(canAccessPathForRole(href, admin), true, href);
  }
  assert.equal(canAccessPathForRole("/api/realtime/latest", admin), true);
  const collaborator = { role: "COLABORADOR", status: "ACTIVE" };
  assert.equal(getNavItems(collaborator).some((item) => item.href === "/minhas-horas"), true);
  assert.equal(canAccessPathForRole("/minhas-horas", collaborator), true);
});

test("POC ADS acessa Meus Dados sem acesso à Performance geral", () => {
  const poc = { role: "POC", roleTitle: "Agente", lob: "ADS", status: "ACTIVE" };

  assert.equal(canAccessOwnPerformance(poc), true);
  const menu = getNavItems(poc);
  assert.equal(menu.some((item) => item.href === "/performance/meus-dados"), true);
  assert.equal(menu.some((item) => item.href === "/performance"), false);

  for (const path of ["/performance/meus-dados", "/api/performance/me"]) {
    assert.equal(canAccessPathForRole(path, poc), true, path);
  }
  for (const path of ["/performance", "/api/performance", "/api/performance/export", "/api/performance/import"]) {
    assert.equal(canAccessPathForRole(path, poc), false, path);
  }
  assert.equal(canAccessPerformance(poc), false);
  assert.equal(canImportPerformance(poc), false);
});

test("POC de todas as LOBs continua acessando Meus Dados", () => {
  for (const lob of ["ADS", "PROJECT", "CEC", "VIDEO", "COMMENTS", "ALL", ""]) {
    const poc = { role: "POC", roleTitle: "Agente", lob, status: "ACTIVE" };
    assert.equal(canAccessOwnPerformance(poc), true, lob);
    assert.equal(canAccessPathForRole("/api/performance/me", poc), true, lob);
  }
});

test("acesso pessoal de POC exige agente ativo e não é concedido apenas pela skill", () => {
  for (const denied of [
    { role: "POC", roleTitle: "Agente", status: "INACTIVE" },
    { role: "POC", roleTitle: "Supervisor", status: "ACTIVE" },
    { role: "POC", roleTitle: null, status: "ACTIVE" },
    { role: "RTA", roleTitle: "Agente", skill: "POC", status: "ACTIVE" },
    { role: "SUPERVISOR", roleTitle: "Agente", skill: "POC", status: "ACTIVE" }
  ]) {
    const user = { ...denied, lob: "ADS" };
    assert.equal(canAccessOwnPerformance(user), false);
    assert.equal(canAccessPathForRole("/performance/meus-dados", user), false);
    assert.equal(canAccessPathForRole("/api/performance/me", user), false);
  }
  const normalizedPoc = { role: " poc ", jobTitle: "agente", lob: "ads", status: "ACTIVE" };
  assert.equal(canAccessOwnPerformance(normalizedPoc), true);
});

test("somente ADMIN e WFM alteram cronogramas", () => {
  const allowed = ["ADMIN", "WFM"];
  const denied = ["GESTOR", "SUPERVISOR", "QUALIDADE", "RH", "FINANCEIRO", "TI", "RTA", "POC", "COLABORADOR", "CLIENT", "GLOBAL"];

  for (const role of allowed) assert.equal(roleHasCapability(role, "SCHEDULE_EDIT"), true, role);
  for (const role of denied) assert.equal(roleHasCapability(role, "SCHEDULE_EDIT"), false, role);
});

test("somente ADMIN pode corrigir slots com status aprovado pela Esteira", () => {
  for (const status of [
    "Troca aprovada",
    "Venda de folga aprovada",
    "Folga aprovada",
    "TROCA_APROVADA",
    "VENDA_FOLGA_APROVADA",
    "FOLGA_APROVADA"
  ]) {
    assert.equal(canAdminOverrideWorkflowScheduleStatus({ role: "ADMIN", status: "ACTIVE" }, status), true, status);
    assert.equal(canAdminOverrideWorkflowScheduleStatus({ role: "WFM", status: "ACTIVE" }, status), false, status);
  }
  assert.equal(canAdminOverrideWorkflowScheduleStatus({ role: "ADMIN", status: "INACTIVE" }, "Troca aprovada"), false);
  assert.equal(canAdminOverrideWorkflowScheduleStatus({ role: "ADMIN", status: "ACTIVE" }, "Escalado"), false);
  assert.equal(canAdminOverrideWorkflowScheduleStatus({ role: "ADMIN", status: "ACTIVE" }, "Falta Justificada"), false);
});

test("Supervisor e Qualidade visualizam todos os cronogramas sem poder editar", () => {
  for (const role of ["SUPERVISOR", "QUALIDADE"]) {
    assert.equal(roleHasCapability(role, "SCHEDULE_VIEW"), true, role);
    assert.equal(roleHasCapability(role, "SCHEDULE_EDIT"), false, role);
  }
});

test("RTA visualiza Cronogramas sem poder editar", () => {
  const rta = { role: "RTA", status: "ACTIVE" };
  assert.equal(roleHasCapability("RTA", "SCHEDULE_VIEW"), true);
  assert.equal(roleHasCapability("RTA", "SCHEDULE_EDIT"), false);
  assert.equal(getNavItems(rta).some((item) => item.href === "/escalas"), true);
  assert.equal(canAccessPathForRole("/escalas", rta), true);
});

test("RTA e POC recebem somente o pacote operacional definido", () => {
  for (const role of ["RTA", "POC"]) {
    assert.equal(roleHasCapability(role, "REALTIME_FULL"), true, role);
    assert.equal(roleHasCapability(role, "CAPTURE"), true, role);
    assert.equal(roleHasCapability(role, "STAFF_COVERAGE"), true, role);
    assert.equal(roleHasCapability(role, "BILLING_VIEW"), false, role);
    assert.equal(roleHasCapability(role, "EMPLOYEE_EDIT"), false, role);
  }
});

test("RH e Financeiro apenas visualizam Billing e Financeiro", () => {
  for (const role of ["RH", "FINANCEIRO"]) {
    assert.equal(roleHasCapability(role, "BILLING_VIEW"), true, role);
    assert.equal(roleHasCapability(role, "BILLING_MANAGE"), false, role);
    assert.equal(roleHasCapability(role, "FINANCE_VIEW"), true, role);
    assert.equal(roleHasCapability(role, "FINANCE_MANAGE"), false, role);
    assert.equal(roleHasCapability(role, "EMPLOYEE_ROLE_EDIT"), false, role);
    assert.equal(roleHasCapability(role, "SCHEDULE_EDIT"), false, role);
    assert.equal(roleHasCapability(role, "ADVANCE_MANAGE"), false, role);
  }
});

test("Financeiro altera apenas o status de pagamento do Billing", () => {
  assert.equal(canManageBillingPaymentStatus({ role: "FINANCEIRO" }), true);
  assert.equal(canManageBilling({ role: "FINANCEIRO" }), false);
  assert.equal(canManageBillingPaymentStatus({ role: "RH" }), false);
  assert.equal(canManageBillingPaymentStatus({ role: "ADMIN" }), true);
});

test("cargo/função Financeiro pode alterar o pagamento sem receber administração ampla", () => {
  const financeByJobTitle = { role: "COLABORADOR", roleTitle: "Financeiro" };
  assert.equal(canAccessBilling(financeByJobTitle), true);
  assert.equal(canManageBillingPaymentStatus(financeByJobTitle), true);
  assert.equal(canManageBilling(financeByJobTitle), false);
});

test("Parceiro acessa o próprio invoice pelo pacote pessoal, sem abrir o Billing consolidado", () => {
  assert.equal(roleHasCapability("COLABORADOR", "PERSONAL"), true);
  assert.equal(roleHasCapability("COLABORADOR", "BILLING_VIEW"), false);
  assert.equal(roleHasCapability("COLABORADOR", "BILLING_MANAGE"), false);
});

test("somente ADMIN altera Billing, Financeiro, Adiantamento e roles", () => {
  const restrictedCapabilities = ["BILLING_MANAGE", "FINANCE_MANAGE", "ADVANCE_MANAGE", "EMPLOYEE_ROLE_EDIT"] as const;
  const nonAdminRoles = ["GESTOR", "SUPERVISOR", "WFM", "QUALIDADE", "RH", "FINANCEIRO", "TI", "RTA", "POC", "COLABORADOR", "CLIENT", "GLOBAL"];

  for (const capability of restrictedCapabilities) {
    assert.equal(roleHasCapability("ADMIN", capability), true, capability);
    for (const role of nonAdminRoles) assert.equal(roleHasCapability(role, capability), false, `${role}:${capability}`);
  }
});

test("ADMIN e WFM atualizam automaticamente a necessidade ADS", () => {
  assert.equal(canAutoUpdateAdsRequirement({ role: "ADMIN", status: "ACTIVE" }), true);
  assert.equal(canAutoUpdateAdsRequirement({ role: "WFM", status: "ACTIVE" }), true);
  for (const role of ["GESTOR", "RTA", "POC", "CLIENT", "COLABORADOR"]) {
    assert.equal(canAutoUpdateAdsRequirement({ role, status: "ACTIVE" }), false, role);
  }
});

test("Qualidade, Supervisor e WFM acessam Performance", () => {
  for (const role of ["QUALIDADE", "SUPERVISOR", "WFM"]) {
    assert.equal(roleHasCapability(role, "PERFORMANCE"), true, role);
    assert.equal(canAccessPerformance({ role, status: "ACTIVE" }), true, role);
  }
});

test("Meus Dados da Performance fica restrito ao próprio agente ativo", () => {
  const agent = { role: "COLABORADOR", roleTitle: "Agente", status: "ACTIVE" };

  assert.equal(canAccessOwnPerformance(agent), true);
  assert.equal(canAccessPerformance(agent), false);
  assert.equal(getNavItems(agent).some((item) => item.href === "/performance/meus-dados"), true);
  assert.equal(getNavItems(agent).some((item) => item.href === "/performance"), false);
  assert.equal(canAccessPathForRole("/performance/meus-dados", agent), true);
  assert.equal(canAccessPathForRole("/api/performance/me", agent), true);
  assert.equal(canAccessPathForRole("/api/performance", agent), false);

  for (const denied of [
    { role: "COLABORADOR", roleTitle: "Supervisor", status: "ACTIVE" },
    { role: "SUPERVISOR", roleTitle: "Supervisor", status: "ACTIVE" },
    { role: "ADMIN", roleTitle: "Administrador", status: "ACTIVE" },
    { role: "COLABORADOR", roleTitle: "Agente", status: "INACTIVE" }
  ]) {
    assert.equal(canAccessOwnPerformance(denied), false);
    assert.equal(getNavItems(denied).some((item) => item.href === "/performance/meus-dados"), false);
    assert.equal(canAccessPathForRole("/performance/meus-dados", denied), false);
  }
});

test("WFM acompanha o Report de Turno sem permissão para enviar", () => {
  assert.equal(roleHasCapability("WFM", "SHIFT_REPORT_VIEW"), true);
  assert.equal(roleHasCapability("WFM", "SHIFT_REPORT_SUBMIT"), false);
});

test("somente ADMIN e WFM importam bases de Performance", () => {
  for (const role of ["ADMIN", "WFM"]) {
    assert.equal(canImportPerformance({ role, status: "ACTIVE" }), true, role);
  }

  for (const role of ["GESTOR", "SUPERVISOR", "QUALIDADE", "RH", "FINANCEIRO", "CLIENT", "COLABORADOR"]) {
    assert.equal(canImportPerformance({ role, status: "ACTIVE" }), false, role);
  }
});

test("CLIENT permanece limitado a Filas, Necessidade e Performance", () => {
  for (const capability of ["REALTIME_QUEUES", "STAFF_COVERAGE", "PERFORMANCE"] as const) {
    assert.equal(roleHasCapability("CLIENT", capability), true, capability);
  }
  for (const capability of ["REALTIME_FULL", "CENTRAL", "PIPELINES", "FEEDBACK_SUBMIT", "SCHEDULE_VIEW"] as const) {
    assert.equal(roleHasCapability("CLIENT", capability), false, capability);
  }
});

test("GLOBAL visualiza a operação sem alterar dados", () => {
  for (const capability of ["CENTRAL", "REALTIME_FULL", "CAPTURE", "STAFF_COVERAGE", "PERFORMANCE", "EMPLOYEE_MAP", "EMPLOYEE_SENSITIVE", "SCHEDULE_VIEW", "WORK_HOURS_VIEW", "BILLING_VIEW", "FINANCE_VIEW", "ADVANCE_VIEW", "EQUIPMENT_VIEW"] as const) {
    assert.equal(roleHasCapability("GLOBAL", capability), true, capability);
  }
  for (const capability of ["STAFF_COVERAGE_MANAGE", "EMPLOYEE_EDIT", "EMPLOYEE_ROLE_EDIT", "SCHEDULE_EDIT", "WORK_HOURS_EDIT", "BILLING_MANAGE", "FINANCE_MANAGE", "ADVANCE_MANAGE", "EQUIPMENT_MANAGE", "SETTINGS", "USERS_MANAGE"] as const) {
    assert.equal(roleHasCapability("GLOBAL", capability), false, capability);
  }
});

test("Equipamentos e Logística fica oculto para todos os perfis", () => {
  for (const role of allAppRoles) {
    assert.equal(getNavItems(role).some((item) => item.href === "/equipamentos"), false, role);
  }
  assert.equal(getNavItems("ADMIN").some((item) => item.href === "/configuracoes"), true);
  assert.equal(getNavItems("TI").some((item) => item.href === "/meu-perfil"), true);
});

test("Coordenador e Gerente usam a matriz de GESTOR", () => {
  assert.equal(normalizeAccessRole("COORDENADOR"), "GESTOR");
  assert.equal(normalizeAccessRole("GERENTE"), "GESTOR");
  assert.equal(roleHasCapability("COORDENADOR", "CENTRAL"), true);
  assert.equal(roleHasCapability("GESTOR", "STAFF_COVERAGE_MANAGE"), true);
  assert.equal(roleHasCapability("GESTOR", "WORK_HOURS_EDIT"), true);
  assert.equal(roleHasCapability("GESTOR", "EMPLOYEE_EDIT"), true);
  assert.equal(roleHasCapability("GESTOR", "EMPLOYEE_SENSITIVE"), false);
  assert.equal(roleHasCapability("GERENTE", "FINANCE_VIEW"), false);
});

test("skill, cargo e e-mail não concedem permissões fora da role", () => {
  const collaborator = {
    role: "COLABORADOR",
    email: "runyukio@gmail.com",
    roleTitle: "WFM",
    jobTitle: "Administrador",
    skill: "RTA POC",
    status: "ACTIVE"
  };

  assert.equal(canAccessRealTime(collaborator), false);
  assert.equal(canAccessWorkSessionMonitoring(collaborator), false);
  assert.equal(canAccessFinanceiro(collaborator), false);
  assert.equal(canEditSchedule(collaborator), false);
});
