import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { prisma } from "./prisma";
import { mockPrismaDelegate } from "./prisma-test-delegate";
import { createPairedSwap, updatePairedSwap, validatePairedDates, listPairedSwapPartners, PAIRED_SWAP_KIND } from "./paired-day-off-service";
import { createOperationalRequest, getOperationalRequest, listOperationalRequests, updateOperationalRequestStatus, type CreateRequestInput } from "./request-service";

const requesterActor = { email: "requester@test.invalid", name: "Ana", role: "COLABORADOR" as const };
const partnerActor = { email: "partner@test.invalid", name: "Bia", role: "COLABORADOR" as const };
const supervisorActor = { email: "supervisor@test.invalid", name: "Supervisor", role: "SUPERVISOR" as const };
const wfmActor = { email: "wfm@test.invalid", name: "WFM", role: "WFM" as const };
const adminActor = { email: "admin@test.invalid", name: "Admin", role: "ADMIN" as const };
const current = "2026-11-10", desired = "2026-11-12";
const input: CreateRequestInput = { type: "Troca Casada", title: "Troca Casada", description: "Compromisso", justification: "Compromisso", priority: "Média" as const,
  dayOffKind: PAIRED_SWAP_KIND, partnerEmployeeId: "partner", acknowledgement: true, currentDayOffDate: current, desiredDayOffDate: desired };

function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-16T12:00:00Z") });
  const profile = (id: string, name: string) => ({ id, fullName: name, wbLogin: id, userId: `${id}-user`, deletedAt: null, terminationDate: null,
    roleTitle: "Agente", operationalStatus: "Ativo", lobId: "ads", shiftId: "night", supervisorId: "supervisor", shift: { name: "Noite" }, lob: { name: "ADS" }, user: { id: `${id}-user`, status: "ACTIVE" } });
  const profiles = [profile("requester", "Ana"), profile("partner", "Bia")];
  const schedule = (id: string, employeeId: string, date: string, off: boolean, startsAt: string) => ({ id, employeeId, date: new Date(`${date}T00:00:00Z`),
    status: off ? "FOLGA" : "ESCALADO", startsAt: off ? null : startsAt, endsAt: off ? null : "08:00", shiftId: "night", lobId: "ads", supervisorId: "supervisor", deletedAt: null, updatedAt: new Date("2099-10-01T00:00:00Z") });
  const state = {
    request: null as any,
    schedules: [schedule("a1", "requester", current, true, ""), schedule("a2", "requester", desired, false, "23:00"), schedule("b1", "partner", current, false, "22:00"), schedule("b2", "partner", desired, true, "")],
    histories: [] as any[], requestHistories: [] as any[], audits: [] as any[], notifications: [] as any[], pending: [] as any[], casFailure: ""
  };
  const withIncludes = (request: any) => ({ ...request, type: { name: "Troca Casada" }, employee: { ...profiles[0], supervisor: { fullName: "Supervisor", userId: "supervisor-user" } },
    requester: { id: "requester-user", name: "Ana", email: requesterActor.email }, assignee: null,
    comments: [], history: [], createdAt: new Date(), updatedAt: new Date(), deletedAt: null });
  const tx = {
    $queryRaw: async (query: any) => (Array.isArray(query) ? query.join("?") : query.sql).includes("nextNumber") ? [{ nextNumber: "10001" }] : [],
    employeeProfile: { findMany: async () => profiles, findUnique: async () => ({ userId: "supervisor-user" }) },
    user: { findMany: async () => [{ id: "wfm-user" }] },
    requestType: { findUnique: async () => ({ id: "swap-type" }) },
    request: {
      findMany: async () => state.pending,
      create: async ({ data }: any) => { state.request = withIncludes({ ...data, id: "swap" }); return structuredClone(state.request); },
      findUniqueOrThrow: async () => structuredClone(state.request),
      update: async ({ data }: any) => { if (data.history?.create) state.requestHistories.push(data.history.create); state.request = withIncludes({ ...state.request, ...data }); return structuredClone(state.request); }
    },
    schedule: {
      findMany: async () => structuredClone(state.schedules),
      updateMany: async ({ where, data }: any) => {
        if (where.id === state.casFailure) return { count: 0 };
        const row = state.schedules.find(row => row.id === where.id)!;
        Object.assign(row, data); return { count: 1 };
      }
    },
    scheduleChangeHistory: { create: async ({ data }: any) => { state.histories.push(data); return data; } },
    auditLog: { create: async ({ data }: any) => { state.audits.push(data); return data; } },
    notification: { create: async ({ data }: any) => { state.notifications.push(data); return data; } }
  };
  const original = prisma.$transaction;
  prisma.$transaction = (async (callback: any) => {
    const before = structuredClone(state);
    try { return await callback(tx); } catch (error) { Object.assign(state, before); throw error; }
  }) as typeof prisma.$transaction;
  t.after(() => { prisma.$transaction = original; });
  return { state, profiles, tx };
}

test("two acceptances, responsible supervisor and WFM precede atomic schedule transfer", async t => {
  const { state } = fixture(t);
  state.schedules[0].shiftId = "off"; state.schedules[0].lobId = "old-lob";
  state.schedules[3].shiftId = "off"; state.schedules[3].lobId = "old-lob";
  const original = structuredClone(state.schedules);
  await createPairedSwap("requester-user", input);
  assert.deepEqual(state.schedules, original);
  assert.equal(state.request.payload.stage, "PARTNER");
  assert.ok(state.request.payload.requesterAcceptedAt);
  assert.equal(state.request.payload.partnerAcceptedAt, null);
  state.request.payload.snapshots = state.request.payload.snapshots.map((row: any) => Object.fromEntries(Object.entries(row).reverse()));
  assert.deepEqual(state.notifications.map(row => row.userId), ["requester-user", "partner-user"]);
  for (const [actor, id] of [[requesterActor, "requester-user"], [supervisorActor, "supervisor-user"], [wfmActor, "wfm-user"]] as const) {
    await assert.rejects(updatePairedSwap(actor, id, "swap", "Aprovado"), /Sem permissão/);
  }
  await updatePairedSwap(partnerActor, "partner-user", "swap", "Aprovado");
  assert.ok(state.request.payload.partnerAcceptedAt);
  assert.equal(state.request.payload.stage, "SUPERVISOR");
  assert.deepEqual(state.schedules, original);
  await assert.rejects(updatePairedSwap(supervisorActor, "unrelated-supervisor", "swap", "Aprovado"), /Sem permissão/);
  await assert.rejects(updatePairedSwap(wfmActor, "wfm-user", "swap", "Aprovado"), /Sem permissão/);
  await updatePairedSwap(supervisorActor, "supervisor-user", "swap", "Aprovado");
  assert.equal(state.request.status, "EM_ANALISE");
  assert.equal(state.request.payload.stage, "WFM");
  assert.deepEqual(state.schedules, original);
  const result = await updatePairedSwap(wfmActor, "wfm-user", "swap", "Aprovado");
  assert.equal(result.scheduleUpdated, true);
  assert.equal(state.request.status, "APROVADO");
  assert.deepEqual(state.schedules.map(row => [row.status, row.startsAt, row.endsAt]), [
    ["TROCA_APROVADA", "22:00", "08:00"], ["FOLGA_APROVADA", null, null], ["FOLGA_APROVADA", null, null], ["TROCA_APROVADA", "23:00", "08:00"]
  ]);
  assert.deepEqual([state.schedules[0], state.schedules[3]].map(row => [row.shiftId, row.lobId]), [["night", "ads"], ["night", "ads"]]);
  assert.equal(state.histories.length, 4);
  assert.equal(state.audits.filter(row => row.entity === "Schedule").length, 4);
  await assert.rejects(updatePairedSwap(wfmActor, "wfm-user", "swap", "Aprovado"), /encerrada/);
});

for (const actor of [adminActor, wfmActor]) {
  test(`${actor.role} can conclude an applied paired swap through the request service without reapplying schedules`, async t => {
    const { state, tx } = fixture(t);
    await createPairedSwap("requester-user", input);
    await updatePairedSwap(partnerActor, "partner-user", "swap", "Aprovado");
    await updatePairedSwap(supervisorActor, "supervisor-user", "swap", "Aprovado");
    await updatePairedSwap(wfmActor, "wfm-user", "swap", "Aprovado");
    const originalSchedules = structuredClone(state.schedules);
    const approvedPayload = structuredClone(state.request.payload);
    const actorId = `${actor.role.toLowerCase()}-user`;
    mockPrismaDelegate(t, "user", { findUnique: async () => ({ id: actorId, name: actor.name, email: actor.email, role: { name: actor.role }, status: "ACTIVE", employeeProfile: null }) });
    mockPrismaDelegate(t, "request", { findFirst: async () => state.request, findMany: async () => [state.request], count: async () => 1, groupBy: async () => [] });
    mockPrismaDelegate(t, "employeeProfile", { findMany: async () => [] });
    const detail = await getOperationalRequest(actor, "swap");
    assert.ok(detail);
    assert.equal(detail.canWfmFinal, false);
    assert.equal(detail.canConclude, true);
    assert.equal((await listOperationalRequests(actor)).data[0].canConclude, true);
    tx.schedule.findMany = async () => { throw new Error("Completion must not reload or revalidate schedules"); };
    tx.employeeProfile.findUnique = async () => { throw new Error("Completion must not depend on the current supervisor"); };
    const result = await updateOperationalRequestStatus(actor, "swap", "Concluído", "Conferência administrativa finalizada");
    assert.ok(result && result !== "FORBIDDEN" && "data" in result, JSON.stringify(result));
    assert.equal(result.persisted, true);
    assert.equal(result.scheduleUpdated, false);
    assert.equal(result.data.status, "Concluído");
    assert.equal(result.data.canConclude, false);
    assert.equal(state.request.status, "CONCLUIDO");
    assert.deepEqual(state.request.payload, approvedPayload);
    assert.deepEqual(state.schedules, originalSchedules);
    assert.equal(state.histories.length, 4);
    assert.equal(state.audits.filter(row => row.entity === "Schedule").length, 4);
    assert.ok(state.requestHistories.some(row => row.actorId === actorId && row.from === "APROVADO" && row.to === "CONCLUIDO" && row.reason === "Conferência administrativa finalizada"));
    assert.ok(state.audits.some(row => row.entity === "Request" && row.actorId === actorId && row.action === "EDICAO" && row.newValue.status === "CONCLUIDO"));
    await assert.rejects(updatePairedSwap(actor, actorId, "swap", "Concluído"), /encerrada/);
  });
}

test("paired completion rejects early stages, unauthorized users, unapplied swaps and closed requests", async t => {
  const { state } = fixture(t);
  await createPairedSwap("requester-user", input);
  for (const stage of ["PARTNER", "SUPERVISOR", "WFM"]) {
    state.request.payload.stage = stage;
    await assert.rejects(updatePairedSwap(adminActor, "admin-user", "swap", "Concluído"));
    assert.equal(state.request.status, "ABERTO");
  }
  state.request.payload.stage = "DONE";
  state.request.status = "APROVADO";
  state.request.payload.scheduleApplicationStatus = "APPLIED";
  for (const role of ["SUPERVISOR", "GESTOR", "COLABORADOR", "GLOBAL", "QUALIDADE"] as const) {
    await assert.rejects(updatePairedSwap({ ...adminActor, role }, `${role}-user`, "swap", "Concluído"), /permissão/);
    assert.equal(state.request.status, "APROVADO");
  }
  for (const application of ["PENDING", "NOT_APPLIED"]) {
    state.request.payload.scheduleApplicationStatus = application;
    await assert.rejects(updatePairedSwap(adminActor, "admin-user", "swap", "Concluído"));
    assert.equal(state.request.status, "APROVADO");
  }
  for (const status of ["RECUSADO", "CANCELADO", "CONCLUIDO"]) {
    state.request.status = status;
    await assert.rejects(updatePairedSwap(adminActor, "admin-user", "swap", "Concluído"), /encerrada/);
    assert.equal(state.request.status, status);
  }
  assert.equal(state.histories.length, 0);
  assert.equal(state.requestHistories.length, 0);
});

test("admin can approve each paired swap stage without recording consent on the partner's behalf", async t => {
  const { state } = fixture(t);
  await createPairedSwap("requester-user", input);
  const original = structuredClone(state.schedules);
  mockPrismaDelegate(t, "user", { findUnique: async () => ({ id: "admin-user", name: "Admin", email: adminActor.email, role: { name: "ADMIN" }, status: "ACTIVE", employeeProfile: null }) });
  mockPrismaDelegate(t, "request", { findFirst: async () => state.request, findMany: async () => [state.request], count: async () => 1, groupBy: async () => [] });
  mockPrismaDelegate(t, "employeeProfile", { findMany: async () => [] });
  await assert.rejects(updatePairedSwap(adminActor, "admin-user", "swap", "Aprovado"), /Atualize a página da Esteira/);
  for (const stage of ["PARTNER", "SUPERVISOR"] as const) {
    assert.equal(state.request.payload.stage, stage);
    const detail = await getOperationalRequest(adminActor, "swap");
    assert.ok(detail);
    assert.equal(detail.canPartnerAccept, false);
    assert.equal(detail.canApprovePartnerStep, stage === "PARTNER");
    assert.equal(detail.canSupervisorStep, stage === "SUPERVISOR");
    assert.equal(detail.canWfmFinal, false);
    assert.equal(detail.canReject, true);
    const approval = await updateOperationalRequestStatus(adminActor, "swap", "Aprovado", undefined, { expectedPairedSwapStage: stage });
    assert.ok(approval && approval !== "FORBIDDEN" && "data" in approval, JSON.stringify(approval));
    assert.equal(approval.scheduleUpdated, false);
    assert.equal(approval.data.payload?.stage, stage === "PARTNER" ? "SUPERVISOR" : "WFM");
    await assert.rejects(updatePairedSwap(adminActor, "admin-user", "swap", "Aprovado", undefined, stage), /etapa da troca casada mudou/);
    assert.deepEqual(state.schedules, original);
  }
  assert.equal(state.request.payload.partnerAcceptedAt, null);
  assert.ok(state.request.payload.partnerApprovedByAdminAt);
  assert.equal(state.request.payload.partnerApprovedByAdminId, "admin-user");
  assert.equal(state.request.payload.supervisorApprovedById, "admin-user");
  assert.equal(state.request.payload.supervisorApprovedByAdmin, true);
  const detail = await getOperationalRequest(adminActor, "swap");
  assert.ok(detail);
  assert.equal(detail.status, "Em análise");
  assert.equal(detail.canWfmFinal, true);
  assert.equal(detail.canReject, true);
  assert.equal((await listOperationalRequests(adminActor)).data[0].canWfmFinal, true);
  const result = await updateOperationalRequestStatus(adminActor, "swap", "Aprovado", undefined, { expectedPairedSwapStage: "WFM" });
  assert.ok(result && result !== "FORBIDDEN" && "data" in result, JSON.stringify(result));
  assert.equal(result.scheduleUpdated, true);
  assert.equal(result.persisted, true);
  assert.equal(result.data.canWfmFinal, false);
  assert.equal(state.request.status, "APROVADO");
  assert.equal(state.request.payload.stage, "DONE");
  assert.equal(state.request.payload.scheduleApplicationStatus, "APPLIED");
  assert.equal(state.request.payload.wfmApprovedById, "admin-user");
  assert.ok(state.request.payload.wfmApprovedAt);
  assert.deepEqual(state.audits.filter(row => row.entity === "Request" && row.action === "APROVACAO").map(row => [row.actorId, row.previousValue.stage, row.newValue.stage]), [
    ["admin-user", "PARTNER", "SUPERVISOR"], ["admin-user", "SUPERVISOR", "WFM"], ["admin-user", "WFM", "DONE"]
  ]);
  assert.deepEqual(state.schedules.map(row => [row.status, row.startsAt, row.endsAt]), [
    ["TROCA_APROVADA", "22:00", "08:00"], ["FOLGA_APROVADA", null, null], ["FOLGA_APROVADA", null, null], ["TROCA_APROVADA", "23:00", "08:00"]
  ]);
  assert.equal(state.histories.length, 4);
  assert.ok(state.histories.every(row => row.changedById === "admin-user"));
  await assert.rejects(updatePairedSwap(adminActor, "admin-user", "swap", "Aprovado"), /encerrada/);
});

test("admin can reject at the final stage with a reason and without changing schedules", async t => {
  const { state } = fixture(t);
  await createPairedSwap("requester-user", input);
  await updatePairedSwap(partnerActor, "partner-user", "swap", "Aprovado");
  await updatePairedSwap(supervisorActor, "supervisor-user", "swap", "Aprovado");
  const original = structuredClone(state.schedules);
  await assert.rejects(updatePairedSwap(adminActor, "admin-user", "swap", "Recusado"), /motivo/);
  const result = await updatePairedSwap(adminActor, "admin-user", "swap", "Recusado", "Datas indisponíveis");
  assert.equal(result.scheduleUpdated, false);
  assert.equal(state.request.status, "RECUSADO");
  assert.equal(state.request.payload.scheduleApplicationStatus, "NOT_APPLIED");
  assert.deepEqual(state.schedules, original);
  assert.equal(state.histories.length, 0);
});

test("an admin approval without a stage advances supervision once and never applies schedules", async t => {
  const { state } = fixture(t);
  await createPairedSwap("requester-user", input);
  await updatePairedSwap(partnerActor, "partner-user", "swap", "Aprovado");
  const original = structuredClone(state.schedules);
  mockPrismaDelegate(t, "user", { findUnique: async () => ({
    id: "admin-user", name: "Admin", email: adminActor.email, role: { name: "ADMIN" }, status: "ACTIVE", employeeProfile: null
  }) });
  mockPrismaDelegate(t, "request", { findFirst: async () => state.request });

  const result = await updateOperationalRequestStatus(adminActor, "swap", "Aprovado", undefined, {});
  assert.ok(result && typeof result === "object" && "data" in result, JSON.stringify(result));
  assert.equal(result.data.status, "Em análise");
  assert.equal(result.data.payload?.stage, "WFM");
  assert.equal(result.scheduleUpdated, false);
  assert.equal(state.request.payload.supervisorApprovedById, "admin-user");

  const retry = await updateOperationalRequestStatus(adminActor, "swap", "Aprovado", undefined, {});
  assert.ok(retry && typeof retry === "object" && "error" in retry);
  assert.match(retry.error ?? "", /Atualize a página da Esteira/);
  assert.equal(state.request.payload.stage, "WFM");
  assert.equal(state.requestHistories.filter(row => row.action === "Aprovação administrativa da etapa da supervisão").length, 1);
  assert.deepEqual(state.schedules, original);
});

test("admin final approval preserves required acceptances, responsible supervisor and schedule validation", async t => {
  const { state } = fixture(t);
  await createPairedSwap("requester-user", input);
  await updatePairedSwap(partnerActor, "partner-user", "swap", "Aprovado");
  await updatePairedSwap(supervisorActor, "supervisor-user", "swap", "Aprovado");
  const payload = structuredClone(state.request.payload);
  const original = structuredClone(state.schedules);
  for (const patch of [{ requesterAcceptedAt: null }, { partnerAcceptedAt: null }, { supervisorApprovedAt: null }, { supervisorApprovedById: "unrelated-supervisor" }]) {
    state.request.payload = { ...payload, ...patch };
    await assert.rejects(updatePairedSwap(adminActor, "admin-user", "swap", "Aprovado", undefined, "WFM"), /aceite do solicitante/);
    assert.deepEqual(state.schedules, original);
  }
  state.request.payload = payload;
  state.schedules[1].startsAt = "23:30";
  await assert.rejects(updatePairedSwap(adminActor, "admin-user", "swap", "Aprovado", undefined, "WFM"), /cronograma mudou/);
  assert.equal(state.request.status, "EM_ANALISE");
  assert.equal(state.histories.length, 0);
});

for (const role of ["COLABORADOR", "SUPERVISOR", "GESTOR"] as const) {
  test(`${role} cannot perform WFM final approval or rejection`, async t => {
    const { state } = fixture(t);
    await createPairedSwap("requester-user", input);
    await updatePairedSwap(partnerActor, "partner-user", "swap", "Aprovado");
    await updatePairedSwap(supervisorActor, "supervisor-user", "swap", "Aprovado");
    const actor = { ...requesterActor, role };
    mockPrismaDelegate(t, "user", { findUnique: async () => ({ id: "requester-user", name: "Ana", email: actor.email, role: { name: role }, status: "ACTIVE", employeeProfile: null }) });
    mockPrismaDelegate(t, "request", { findFirst: async () => state.request });
    const detail = await getOperationalRequest(actor, "swap");
    assert.ok(detail);
    assert.equal(detail.canWfmFinal, false);
    for (const status of ["Aprovado", "Recusado"] as const) {
      await assert.rejects(updatePairedSwap(actor, "requester-user", "swap", status, "Motivo"), /Sem permissão/);
    }
    assert.equal(state.request.status, "EM_ANALISE");
    assert.equal(state.histories.length, 0);
  });
}

test("cross-LOB, cross-shift, self, inactive and reversed days are rejected without creating a request", async t => {
  const { state, profiles } = fixture(t);
  for (const patch of [{ lobId: "cec" }, { shiftId: "morning" }, { operationalStatus: "Desligado" }]) {
    const previous = { ...profiles[1] };
    Object.assign(profiles[1], patch);
    await assert.rejects(createPairedSwap("requester-user", input));
    Object.assign(profiles[1], previous);
    assert.equal(state.request, null);
  }
  await assert.rejects(createPairedSwap("requester-user", { ...input, partnerEmployeeId: "requester" }), /outro parceiro/);
  await assert.rejects(createPairedSwap("requester-user", { ...input, currentDayOffDate: desired, desiredDayOffDate: current }), /Na sua folga/);
  await assert.rejects(createPairedSwap("requester-user", { ...input, acknowledgement: false }), /aceite/);
  assert.equal(state.request, null);
});

test("pending invitation involving either employee prevents a second request on the same dates", async t => {
  const { state } = fixture(t);
  state.pending = [{ payload: { partnerEmployeeId: "requester", currentDayOffDate: current } }];
  await assert.rejects(createPairedSwap("requester-user", input), /solicitação pendente/);
  assert.equal(state.request, null);
});

test("rejection and requester cancellation leave all schedules untouched", async t => {
  const { state } = fixture(t);
  await createPairedSwap("requester-user", input);
  const original = structuredClone(state.schedules);
  await assert.rejects(updatePairedSwap(partnerActor, "partner-user", "swap", "Recusado"), /motivo/);
  await updatePairedSwap(partnerActor, "partner-user", "swap", "Recusado", "Não posso");
  assert.equal(state.request.status, "RECUSADO");
  assert.deepEqual(state.schedules, original);
  await createPairedSwap("requester-user", input);
  await updatePairedSwap(partnerActor, "partner-user", "swap", "Aprovado");
  await updatePairedSwap(supervisorActor, "supervisor-user", "swap", "Aprovado");
  await updatePairedSwap(requesterActor, "requester-user", "swap", "Cancelado");
  assert.equal(state.request.status, "CANCELADO");
  assert.deepEqual(state.schedules, original);
});

test("changed schedule blocks final approval; concurrent write rolls back all four changes and audit", async t => {
  const { state } = fixture(t);
  await createPairedSwap("requester-user", input);
  await updatePairedSwap(partnerActor, "partner-user", "swap", "Aprovado");
  await updatePairedSwap(supervisorActor, "supervisor-user", "swap", "Aprovado");
  state.schedules[1].startsAt = "23:30";
  await assert.rejects(updatePairedSwap(wfmActor, "wfm-user", "swap", "Aprovado"), /cronograma mudou/);
  state.schedules[1].startsAt = "23:00";
  state.casFailure = "b2";
  const before = structuredClone(state);
  await assert.rejects(updatePairedSwap(wfmActor, "wfm-user", "swap", "Aprovado"), /alterado por outra ação/);
  assert.deepEqual(state, before);
});

test("invalid, same, current and past dates fail; future dates preserve the operational date", () => {
  for (const date of ["bad", "2099-99-10", "2099-02-30", "2026-10-16", "2026-10-15"]) {
    assert.throws(() => validatePairedDates(date, desired, "2026-10-16"));
  }
  assert.throws(() => validatePairedDates(current, current, "2026-10-16"), /diferentes/);
  assert.doesNotThrow(() => validatePairedDates(current, desired, "2026-10-16"));
});

test("only same-LOB same-shift active agents appear in the partner selector", async t => {
  const { profiles } = fixture(t);
  mockPrismaDelegate(t, "employeeProfile", { findUnique: async () => profiles[0], findMany: async () => [profiles[1], { ...profiles[1], id: "inactive", operationalStatus: "Inativo" }, { ...profiles[1], id: "staff", roleTitle: "WFM" }] });
  assert.deepEqual((await listPairedSwapPartners("requester-user")).map(row => row.id), ["partner"]);
});

test("request integration exposes invitations to the invited user and disables early approvals", async t => {
  const { state, profiles } = fixture(t);
  await createPairedSwap("requester-user", input);
  const user = { id: "partner-user", name: "Bia", email: partnerActor.email, role: { name: "COLABORADOR" }, status: "ACTIVE", employeeProfile: profiles[1] };
  mockPrismaDelegate(t, "user", { findUnique: async () => user });
  mockPrismaDelegate(t, "request", { findFirst: async () => state.request, count: async () => 1, groupBy: async () => [], findMany: async ({ where }: any) => {
    assert.equal(where.AND[0].OR[1].payload.equals, "partner-user");
    return [state.request];
  } });
  mockPrismaDelegate(t, "employeeProfile", { findMany: async () => [] });
  const detail = await getOperationalRequest(partnerActor, "swap");
  assert.ok(detail);
  assert.equal(detail.canPartnerAccept, true);
  assert.equal(detail.canSupervisorStep, false);
  assert.equal(detail.canWfmFinal, false);
  assert.equal(detail.canCancelPairedSwap, false);
  assert.equal(detail.nextStep, "Aceite do parceiro");
  assert.equal((await listOperationalRequests(partnerActor, { scope: "mine" })).data.length, 1);
});

test("creation API service routes paired requests through the two-person workflow", async t => {
  const { profiles } = fixture(t);
  mockPrismaDelegate(t, "user", { findUnique: async () => ({ id: "requester-user", name: "Ana", email: requesterActor.email, status: "ACTIVE", role: { name: "COLABORADOR" }, employeeProfile: profiles[0] }) });
  const result = await createOperationalRequest(requesterActor, input);
  assert.ok("data" in result, JSON.stringify(result));
  if (!("data" in result)) return;
  assert.equal(result.persisted, true);
  assert.equal(result.data.nextStep, "Aceite do parceiro");
  assert.equal(result.data.canCancelPairedSwap, true);
});

for (const date of ["2026-12-32", "2027-02-29", "bad", ""]) {
  test(`paired swap still rejects invalid dates: ${date}`, async () => {
    await assert.rejects(createPairedSwap("requester-user", { ...input, desiredDayOffDate: date }), /datas válidas/);
    const result = await createOperationalRequest(requesterActor, { ...input, desiredDayOffDate: date });
    assert.ok("error" in result);
    assert.match(result.error ?? "", /datas válidas/);
  });
}

for (const [currentDate, desiredDate] of [["2026-12-10", "2026-12-12"], ["2026-12-31", "2027-01-02"], ["2027-02-10", "2027-02-12"]]) {
  test(`paired swap can be created outside October/November: ${currentDate} to ${desiredDate}`, async t => {
    const { state, profiles } = fixture(t);
    state.schedules.forEach(row => { row.date = new Date(`${row.date.toISOString().slice(0, 10) === current ? currentDate : desiredDate}T00:00:00Z`); });
    mockPrismaDelegate(t, "user", { findUnique: async () => ({ id: "requester-user", name: "Ana", email: requesterActor.email, status: "ACTIVE", role: { name: "COLABORADOR" }, employeeProfile: profiles[0] }) });
    const result = await createOperationalRequest(requesterActor, { ...input, currentDayOffDate: currentDate, desiredDayOffDate: desiredDate });
    assert.ok("data" in result, JSON.stringify(result));
    assert.equal(state.request.payload.currentDayOffDate, currentDate);
    assert.equal(state.request.payload.desiredDayOffDate, desiredDate);
    assert.equal(state.request.payload.stage, "PARTNER");
  });
}


for (const stage of ["PARTNER", "SUPERVISOR", "WFM"]) {
  test(`ADMIN can refuse at the ${stage} stage, with reason, history and audit, without changing schedules`, async t => {
    const { state, tx } = fixture(t);
    await createPairedSwap("requester-user", input);
    if (stage !== "PARTNER") await updatePairedSwap(partnerActor, "partner-user", "swap", "Aprovado");
    if (stage === "WFM") await updatePairedSwap(supervisorActor, "supervisor-user", "swap", "Aprovado");
    const original = structuredClone(state.schedules);
    tx.employeeProfile.findUnique = async () => { throw new Error("Administrative refusal must not depend on a supervisor login"); };
    mockPrismaDelegate(t, "user", { findUnique: async () => ({ id: "admin-user", name: "Admin", email: adminActor.email, role: { name: "ADMIN" }, status: "ACTIVE", employeeProfile: null }) });
    mockPrismaDelegate(t, "request", { findFirst: async () => structuredClone(state.request) });
    assert.equal((await getOperationalRequest(adminActor, "swap"))?.canReject, true);
    await assert.rejects(updatePairedSwap(adminActor, "admin-user", "swap", "Recusado"), /motivo/);
    const result = await updateOperationalRequestStatus(adminActor, "swap", "Recusado", "Recusa administrativa justificada");
    assert.ok(result && typeof result === "object" && "data" in result);
    assert.equal(result.data.status, "Recusado");
    assert.equal(result.data.canReject, false);
    assert.equal(result.scheduleUpdated, false);
    assert.deepEqual(state.schedules, original);
    assert.equal(state.histories.length, 0);
    assert.ok(state.requestHistories.some(row => row.to === "RECUSADO" && row.actorId === "admin-user" && row.reason === "Recusa administrativa justificada"));
    assert.ok(state.audits.some(row => row.entity === "Request" && row.action === "RECUSA" && row.actorId === "admin-user"));
  });
}

test("ADMIN cannot refuse an approved and applied paired swap or one with already applied schedules", async t => {
  const { state } = fixture(t);
  await createPairedSwap("requester-user", input);
  await updatePairedSwap(partnerActor, "partner-user", "swap", "Aprovado");
  await updatePairedSwap(supervisorActor, "supervisor-user", "swap", "Aprovado");
  await updatePairedSwap(wfmActor, "wfm-user", "swap", "Aprovado");
  const original = structuredClone(state.schedules);
  mockPrismaDelegate(t, "user", { findUnique: async () => ({ id: "admin-user", name: "Admin", email: adminActor.email, role: { name: "ADMIN" }, status: "ACTIVE", employeeProfile: null }) });
  mockPrismaDelegate(t, "request", { findFirst: async () => structuredClone(state.request) });
  assert.equal((await getOperationalRequest(adminActor, "swap"))?.canReject, false);
  await assert.rejects(updatePairedSwap(adminActor, "admin-user", "swap", "Recusado", "Motivo"), /aprovada ou aplicada/);
  state.request.status = "EM_ANALISE";
  state.request.payload.stage = "WFM";
  await assert.rejects(updatePairedSwap(adminActor, "admin-user", "swap", "Recusado", "Motivo"), /aprovada ou aplicada/);
  assert.deepEqual(state.schedules, original);
});


for (const stage of ["PARTNER", "SUPERVISOR"]) {
  for (const role of ["WFM", "GESTOR", "COLABORADOR", "SUPERVISOR"] as const) {
    test(`${role} cannot use ADMIN refusal at another person's ${stage} stage`, async t => {
      const { state } = fixture(t);
      await createPairedSwap("requester-user", input);
      if (stage === "SUPERVISOR") await updatePairedSwap(partnerActor, "partner-user", "swap", "Aprovado");
      const before = structuredClone(state.schedules);
      await assert.rejects(updatePairedSwap({ ...adminActor, role }, "unrelated-user", "swap", "Recusado", "Motivo"), /Sem permissão/);
      assert.equal(state.request.status, "ABERTO");
      assert.deepEqual(state.schedules, before);
    });
  }
}
