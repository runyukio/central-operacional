import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { encode, type JWT } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { middleware } from "./middleware";
import { sessionValidationData } from "./lib/session-validation";
import { sessionAuthVersion } from "./lib/session-security";
import type { PasswordUserRecord } from "./lib/password-user-repository";

const testSecret = randomBytes(32).toString("hex");
const previousSecret = process.env.NEXTAUTH_SECRET;
const previousLookup = sessionValidationData.findUser;
let currentUser: PasswordUserRecord | null = null;
before(() => { process.env.NEXTAUTH_SECRET = testSecret; });
after(() => {
  sessionValidationData.findUser = previousLookup;
  if (previousSecret === undefined) delete process.env.NEXTAUTH_SECRET;
  else process.env.NEXTAUTH_SECRET = previousSecret;
});

async function requestAs(path: string, claims?: JWT) {
  const headers = new Headers();
  if (claims) {
    currentUser = { id: "u1", email: "test@example.com", name: "Test", passwordHash: "test-hash", status: "ACTIVE",
      roleName: String(claims.role), roleTitle: claims.roleTitle ?? null, skill: null, lob: claims.lob ?? null,
      mustChangePassword: Boolean(claims.mustChangePassword), temporaryPassword: false, updatedAt: new Date("2026-09-06T12:00:00Z"),
      passwordChangedAt: new Date(), lastPasswordResetAt: null };
    sessionValidationData.findUser = async () => currentUser;
    const token = await encode({ token: { ...claims, sub: currentUser.id, email: currentUser.email, authVersion: sessionAuthVersion(currentUser) }, secret: testSecret, maxAge: 60 });
    headers.set("authorization", `Bearer ${token}`);
  }
  return middleware(new NextRequest(`http://localhost${path}`, { headers }));
}

test("middleware libera as telas pessoais de POC ADS sem liberar Performance geral", async () => {
  const poc = { role: "POC", roleTitle: "Agente", lob: "ADS" };
  for (const path of ["/performance/meus-dados", "/api/performance/me"]) {
    const response = await requestAs(path, poc);
    assert.equal(response.headers.get("x-middleware-next"), "1", path);
  }
  for (const path of ["/api/performance", "/api/performance/export", "/api/performance/import"]) {
    assert.equal((await requestAs(path, poc)).status, 403, path);
  }
  for (const path of ["/performance"]) {
    assert.equal((await requestAs(path, poc)).status, 307, path);
  }
});

test("Rifa encerrada bloqueia links antigos e todos os métodos sem consultar sessão ou banco", async () => {
  const lookup = sessionValidationData.findUser;
  sessionValidationData.findUser = async () => { throw new Error("Retired routes must not query the database"); };
  try {
    for (const role of ["ADMIN", "WFM", "GESTOR", "SUPERVISOR", "POC", "COLABORADOR", undefined]) {
      const headers = new Headers();
      if (role) headers.set("authorization", `Bearer ${await encode({
        token: { sub: "u1", role, lob: "ADS", roleTitle: "Agente" },
        secret: testSecret, maxAge: 60
      })}`);
      for (const path of ["/campanha", "/campanha/agente", "/campanha/staff", "/api/campaigns/raffle", "/api/campaigns/raffle/export?campaignId=old"]) {
        for (const method of ["GET", "POST", "DELETE", "PUT", "PATCH", "HEAD", "OPTIONS"]) {
          const response = await middleware(new NextRequest(`http://localhost${path}`, { method, headers }));
          assert.equal(response.status, 410, `${role}: ${method} ${path}`);
          assert.equal(response.headers.get("Cache-Control"), "no-store");
          assert.equal(response.headers.get("x-middleware-next"), null);
          if (path.startsWith("/api/")) assert.equal((await response.json()).success, false);
          else assert.match(await response.text(), /Rifa foi encerrada/);
        }
      }
    }
  } finally {
    sessionValidationData.findUser = lookup;
  }
});

test("Forecast desativado retorna 410 na rota exata antes da autenticação", async () => {
  const response = await requestAs("/api/performance/forecast?lob=ADS");
  assert.equal(response.status, 410);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), {
    success: false,
    error: "O Forecast está desativado.",
    message: "O Forecast está desativado."
  });

  for (const path of ["/api/performance", "/api/performance/forecast-other", "/api/staff-coverage/ads/planning"]) {
    assert.equal((await requestAs(path)).status, 401, path);
  }
});

test("Equipamentos e Logística desativado bloqueia a página e as APIs para todos os métodos", async () => {
  const routes = [
    "/equipamentos",
    "/equipamentos/antigo",
    "/api/equipment",
    "/api/equipment/export",
    "/api/equipment/template",
    "/api/equipment/import/preview",
    "/api/equipment/import/commit",
    "/api/equipment-tickets"
  ];
  const message = "O módulo de Equipamentos e Logística está desativado.";
  for (const route of routes) {
    for (const method of ["GET", "POST", "PATCH", "PUT", "DELETE", "HEAD", "OPTIONS"]) {
      const response = await middleware(new NextRequest(`http://localhost${route}`, { method }));
      assert.equal(response.status, 410, `${method} ${route}`);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      assert.equal(response.headers.get("x-middleware-next"), null);
      if (route.startsWith("/api/")) assert.equal((await response.json()).message, message);
      else assert.equal(await response.text(), message);
    }
  }
  for (const route of ["/api/requests", "/api/files/upload", "/api/equipment-other"]) {
    assert.equal((await requestAs(route)).status, 401, route);
  }
});

test("justificativas de aderência de horas desativadas bloqueiam rotas antigas", async () => {
  for (const route of [
    "/api/work-hours/adherence",
    "/api/work-hours/adherence/export",
    "/api/work-hours/adherence/filters",
    "/api/work-hours/adherence/summary",
    "/api/meu-espaco/pendencias/hours/antiga"
  ]) {
    for (const method of ["GET", "POST"]) {
      const response = await middleware(new NextRequest(`http://localhost${route}`, { method }));
      assert.equal(response.status, 410, `${method} ${route}`);
    }
  }
  for (const route of ["/api/work-hours", "/api/meu-espaco/pendencias/absence/falta", "/api/meu-espaco/pendencias/overtime/extra"]) {
    assert.equal((await requestAs(route)).status, 401, route);
  }
});

test("middleware permits password reset only for active ADMIN and WFM", async () => {
  for (const role of ["ADMIN", "WFM"]) {
    const response = await requestAs("/api/employees/reset-password", { role });
    assert.equal(response.headers.get("x-middleware-next"), "1", role);
  }
  for (const role of ["SUPERVISOR", "GESTOR", "RH", "FINANCEIRO", "POC", "RTA", "COLABORADOR", "CLIENT"]) {
    assert.equal((await requestAs("/api/employees/reset-password", { role })).status, 403, role);
  }
  assert.equal((await requestAs("/api/employees/reset-password")).status, 401);
});

test("middleware returns 401 for revoked API sessions before any service can run", async () => {
  await requestAs("/api/employees/reset-password", { role: "ADMIN" });
  const claims = { sub: currentUser!.id, email: currentUser!.email, role: "ADMIN", authVersion: sessionAuthVersion(currentUser!) };
  currentUser = { ...currentUser!, status: "BLOCKED" };
  const token = await encode({ token: claims, secret: testSecret, maxAge: 60 });
  const response = await middleware(new NextRequest("http://localhost/api/employees/reset-password", { headers: { authorization: `Bearer ${token}` } }));
  assert.equal(response.status, 401);
  assert.match((await response.json()).message, /Entre novamente/);
});

test("middleware preserva Meus Dados para POC de todas as LOBs", async () => {
  for (const lob of ["ADS", "PROJECT", "CEC", "VIDEO", "COMMENTS"]) {
    const poc = { role: "POC", roleTitle: "Agente", lob };
    assert.equal((await requestAs("/api/performance/me", poc)).status, 200);
  }
});

test("POC e agente sem LOB continuam sem acesso à Performance geral", async () => {
  for (const role of ["POC", "COLABORADOR"]) {
    assert.equal((await requestAs("/api/performance", { role, roleTitle: "Agente" })).status, 403);
  }
});

test("middleware rejects legacy unversioned sessions and explains the new login", async () => {
  await requestAs("/api/employees", { role: "ADMIN" });
  const token = await encode({ token: { sub: currentUser!.id, email: currentUser!.email, role: "ADMIN" }, secret: testSecret, maxAge: 60 });
  const headers = { authorization: `Bearer ${token}` };
  assert.equal((await middleware(new NextRequest("http://localhost/api/employees", { headers }))).status, 401);
  const response = await middleware(new NextRequest("http://localhost/configuracoes", { headers }));
  assert.equal(new URL(response.headers.get("location")!).searchParams.get("reason"), "session-expired");
});

test("telas pessoais continuam exigindo autenticação e troca de senha obrigatória", async () => {
  for (const path of ["/performance/meus-dados", "/meu-perfil"]) {
    const unauthenticated = await requestAs(path);
    assert.equal(new URL(unauthenticated.headers.get("location")!).pathname, "/login");
    const changePassword = await requestAs(path, { role: "POC", roleTitle: "Agente", lob: "ADS", mustChangePassword: true });
    assert.equal(new URL(changePassword.headers.get("location")!).pathname, "/alterar-senha");
  }
});
