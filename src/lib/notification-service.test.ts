import assert from "node:assert/strict";
import test from "node:test";
import { listInternalNotifications, markInternalNotificationRead } from "./notification-service";
import { mockPrismaDelegate } from "./prisma-test-delegate";

test("a lista e a marcação de leitura omitem só as notificações de justificativa de horas", async (t) => {
  const actor = { email: "supervisor@example.test", name: "Supervisor", role: "SUPERVISOR" as const };
  const disabledEntity = "WorkHourAdherenceJustification";
  const visibility = [{ entity: null }, { entity: { not: disabledEntity } }];
  const rows = [
    { id: "adh", entity: disabledEntity },
    { id: "overtime", entity: "WorkHourOvertimeReview" },
    { id: "absence", entity: "AttendanceRecord" },
    { id: "other", entity: null }
  ].map((row) => ({
    ...row, type: "WARNING", title: row.id, createdAt: new Date(), readAt: null, isRead: false,
    href: "/horas-operacionais"
  }));
  mockPrismaDelegate(t, "user", { findUnique: async () => ({ id: "supervisor", employeeProfile: null }) });
  const notifications = mockPrismaDelegate(t, "notification", {
    findMany: async ({ where }) => {
      assert.deepEqual(where, { userId: "supervisor", deletedAt: null, OR: visibility });
      return rows.filter((row) => row.entity !== disabledEntity);
    },
    updateMany: async ({ where }) => {
      assert.deepEqual(where.OR, visibility);
      return { count: 0 };
    }
  });

  assert.deepEqual((await listInternalNotifications(actor)).map((item) => item.id), ["overtime", "absence", "other"]);
  await markInternalNotificationRead(actor, "ALL");
  await markInternalNotificationRead(actor, "adh");
  assert.equal(notifications.updateMany.mock.callCount(), 2);
});
