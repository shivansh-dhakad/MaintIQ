import {
  ALL_PERMISSIONS,
  ApiErrorSchema,
  AuditLogListResponseSchema,
  OrgMemberListResponseSchema,
  type Permission,
  type Role,
} from "@feron/contracts";
import pino from "pino";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { requirePermission } from "../src/middleware/require-permission.js";
import { MemoryMailer } from "../src/modules/auth/mailer.js";
import { InMemoryRateLimiter } from "../src/modules/auth/rate-limiter.js";
import { NoopSessionCache } from "../src/modules/auth/session-cache.js";
import { InMemoryAuthRepository } from "./helpers/in-memory-auth-repo.js";

function setupRbacApp() {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://u:p@localhost:5432/db",
    REDIS_URL: "redis://localhost:6379",
    QDRANT_URL: "http://localhost:6333",
    INTELLIGENCE_URL: "http://localhost:8000",
  });
  const repo = new InMemoryAuthRepository();
  const mailer = new MemoryMailer();
  const rateLimiter = new InMemoryRateLimiter();
  const sessionCache = new NoopSessionCache();

  const app = createApp({
    env,
    logger: pino({ level: "silent" }),
    probes: [],
    auth: {
      repo,
      rateLimiter,
      sessionCache,
      mailer,
      mountProtectedRoutes: (expressApp, { requireAuth }) => {
        for (const perm of ALL_PERMISSIONS) {
          const slug = perm.replace(":", "-");
          expressApp.get(`/api/v1/test-rbac/${slug}`, requireAuth, requirePermission(perm, repo), (_req, res) => {
            res.status(200).json({ ok: true, permission: perm });
          });
        }
      },
    },
  });

  return { app, repo, mailer };
}

async function createSignedInUser(
  app: ReturnType<typeof createApp>,
  mailer: MemoryMailer,
  email: string,
  orgName: string,
) {
  const agent = request.agent(app);
  const csrfRes = await agent.get("/api/v1/auth/csrf");
  const csrf = csrfRes.body.data.csrfToken as string;

  await agent.post("/api/v1/auth/register").set("x-csrf-token", csrf).send({
    email,
    password: "StrongPassword1!",
    fullName: email.split("@")[0] ?? "User",
    organizationName: orgName,
  });

  const token = mailer.sent.find((m) => m.to === email && m.kind === "verification")!.token;
  await agent.post("/api/v1/auth/verify-email").set("x-csrf-token", csrf).send({ token });

  const loginRes = await agent
    .post("/api/v1/auth/login")
    .set("x-csrf-token", csrf)
    .send({ email, password: "StrongPassword1!" });
  expect(loginRes.status).toBe(200);

  return {
    agent,
    csrf: loginRes.body.data.csrfToken as string,
    userId: loginRes.body.data.user.id as string,
    organizationId: loginRes.body.data.activeOrganization.organizationId as string,
  };
}

describe("RBAC and multi-organization isolation", () => {
  it("enforces role permissions across ADMIN, MAINTENANCE_ENGINEER, ANALYST, and VIEWER", async () => {
    const { app, mailer } = setupRbacApp();
    const admin = await createSignedInUser(app, mailer, "admin@orga.com", "Org A");
    const member = await createSignedInUser(app, mailer, "worker@orgb.com", "Org B");

    // Admin adds worker@orgb.com to Org A with specific roles and verifies permission matrix
    const addRes = await admin.agent
      .post("/api/v1/org/members")
      .set("x-csrf-token", admin.csrf)
      .send({ email: "worker@orgb.com", role: "VIEWER" });
    expect(addRes.status).toBe(201);
    const membershipId = addRes.body.data.membershipId as string;

    // Worker switches active organization to Org A
    const switchRes = await member.agent
      .post("/api/v1/auth/switch-organization")
      .set("x-csrf-token", member.csrf)
      .send({ organizationId: admin.organizationId });
    expect(switchRes.status).toBe(200);

    const checkPerm = async (perm: Permission) => {
      const res = await member.agent.get(`/api/v1/test-rbac/${perm.replace(":", "-")}`);
      return res.status;
    };

    // VIEWER: read-only
    expect(await checkPerm("machines:read")).toBe(200);
    expect(await checkPerm("machines:write")).toBe(403);
    expect(await checkPerm("diagnostics:run")).toBe(403);
    expect(await checkPerm("settings:manage_members")).toBe(403);

    // Promote to ANALYST
    await admin.agent
      .patch(`/api/v1/org/members/${membershipId}/role`)
      .set("x-csrf-token", admin.csrf)
      .send({ role: "ANALYST" satisfies Role });

    expect(await checkPerm("diagnostics:run")).toBe(403);
    expect(await checkPerm("investigations:create")).toBe(403);
    expect(await checkPerm("reports:export")).toBe(200);
    expect(await checkPerm("investigations:approve")).toBe(403);
    expect(await checkPerm("machines:write")).toBe(403);

    // Promote to MAINTENANCE_ENGINEER
    await admin.agent
      .patch(`/api/v1/org/members/${membershipId}/role`)
      .set("x-csrf-token", admin.csrf)
      .send({ role: "MAINTENANCE_ENGINEER" satisfies Role });

    expect(await checkPerm("machines:write")).toBe(200);
    expect(await checkPerm("documents:write")).toBe(200);
    expect(await checkPerm("investigations:approve")).toBe(200);
    expect(await checkPerm("reports:approve")).toBe(200);
    expect(await checkPerm("settings:manage_members")).toBe(403);
    expect(await checkPerm("settings:view_audit")).toBe(403);
  });

  it("prevents cross-organization IDOR and privilege escalation", async () => {
    const { app, mailer } = setupRbacApp();
    const orgAAdmin = await createSignedInUser(app, mailer, "admin-a@example.com", "Org Alpha");
    const orgBAdmin = await createSignedInUser(app, mailer, "admin-b@example.com", "Org Beta");
    const engineer = await createSignedInUser(app, mailer, "eng@example.com", "Org Personal");

    // Add engineer to Org Alpha as MAINTENANCE_ENGINEER
    const addEng = await orgAAdmin.agent
      .post("/api/v1/org/members")
      .set("x-csrf-token", orgAAdmin.csrf)
      .send({ email: "eng@example.com", role: "MAINTENANCE_ENGINEER" });
    expect(addEng.status).toBe(201);
    const engMembershipId = addEng.body.data.membershipId as string;

    await engineer.agent
      .post("/api/v1/auth/switch-organization")
      .set("x-csrf-token", engineer.csrf)
      .send({ organizationId: orgAAdmin.organizationId });

    // Non-admin engineer cannot escalate own role or read audit logs
    const selfEscalate = await engineer.agent
      .patch(`/api/v1/org/members/${engMembershipId}/role`)
      .set("x-csrf-token", engineer.csrf)
      .send({ role: "ADMIN" });
    expect(selfEscalate.status).toBe(403);
    expect(ApiErrorSchema.parse(selfEscalate.body).error.code).toBe("FORBIDDEN");

    const auditAttempt = await engineer.agent.get("/api/v1/org/audit-logs");
    expect(auditAttempt.status).toBe(403);

    // Org Alpha admin cannot access Org Beta scoped workspace
    const crossOrgGet = await orgAAdmin.agent.get(
      `/api/v1/org/workspaces/${orgBAdmin.organizationId}/settings`,
    );
    expect(crossOrgGet.status).toBe(403);

    // Org Alpha admin cannot switch into Org Beta without membership
    const crossOrgSwitch = await orgAAdmin.agent
      .post("/api/v1/auth/switch-organization")
      .set("x-csrf-token", orgAAdmin.csrf)
      .send({ organizationId: orgBAdmin.organizationId });
    expect(crossOrgSwitch.status).toBe(403);

    // Org Beta admin cannot modify Org Alpha's membership ID (IDOR protection)
    const crossOrgRolePatch = await orgBAdmin.agent
      .patch(`/api/v1/org/members/${engMembershipId}/role`)
      .set("x-csrf-token", orgBAdmin.csrf)
      .send({ role: "VIEWER" });
    expect(crossOrgRolePatch.status).toBe(404);

    // Last ADMIN in Org Alpha cannot demote themselves
    const membersRes = await orgAAdmin.agent.get("/api/v1/org/members");
    const parsedMembers = OrgMemberListResponseSchema.parse(membersRes.body);
    const adminMembership = parsedMembers.data.members.find((m) => m.userId === orgAAdmin.userId)!;
    const demoteLastAdmin = await orgAAdmin.agent
      .patch(`/api/v1/org/members/${adminMembership.membershipId}/role`)
      .set("x-csrf-token", orgAAdmin.csrf)
      .send({ role: "VIEWER" });
    expect(demoteLastAdmin.status).toBe(409);

    // Org Alpha admin can view audit logs containing denied attempts, isolated from Org Beta
    const orgAAudit = await orgAAdmin.agent.get("/api/v1/org/audit-logs");
    expect(orgAAudit.status).toBe(200);
    const logs = AuditLogListResponseSchema.parse(orgAAudit.body).data.logs;
    expect(logs.some((l) => l.action === "rbac.permission_denied" && l.outcome === "denied")).toBe(true);
  });
});
