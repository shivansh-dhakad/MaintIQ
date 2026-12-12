import type { PrismaClient } from "@prisma/client";
import pino from "pino";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp, type CoreAppDeps } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { MemoryMailer } from "../src/modules/auth/mailer.js";
import { InMemoryRateLimiter } from "../src/modules/auth/rate-limiter.js";
import { NoopSessionCache } from "../src/modules/auth/session-cache.js";
import type { InvestigationResult } from "../src/infra/intelligence-client.js";
import { InMemoryAuthRepository } from "./helpers/in-memory-auth-repo.js";

function machinePrisma() {
  const rows: Record<string, any>[] = [];
  const investigations: Record<string, any>[] = [];
  const evidence: Record<string, any>[] = [];
  const auditLogs: Record<string, any>[] = [];
  const diagnostics: Record<string, any>[] = [];
  const documents: Record<string, any>[] = [];
  const maintenanceCases: Record<string, any>[] = [];
  const db: Record<string, any> = {
    machine: {
      create: async ({ data }: any) => { const row = { id: `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, "0")}`, archivedAt: null, createdAt: new Date(), updatedAt: new Date(), ...data }; rows.push(row); return row; },
      findFirst: async ({ where }: any) => rows.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) ?? null,
      findMany: async ({ where }: any) => rows.filter((row) => row.organizationId === where.organizationId && (where.archivedAt === undefined || (where.archivedAt === null ? row.archivedAt === null : row.archivedAt !== null))),
      count: async ({ where }: any) => rows.filter((row) => row.organizationId === where.organizationId).length,
      update: async ({ where, data }: any) => { const row = rows.find((candidate) => candidate.id === where.id)!; Object.assign(row, data, { updatedAt: new Date() }); return row; },
    },
    sensorUpload: { findMany: async () => [] },
    document: {
      aggregate: async ({ where }: any) => ({ _max: { version: Math.max(0, ...documents.filter((item) => item.organizationId === where.organizationId && item.title === where.title).map((item) => item.version)) } }),
      create: async ({ data }: any) => { const row = { id: `50000000-0000-4000-8000-${String(documents.length + 1).padStart(12, "0")}`, createdAt: new Date(), updatedAt: new Date(), ...data }; documents.push(row); return row; },
      findMany: async ({ where }: any) => documents.filter((item) => item.organizationId === where.organizationId),
      findFirst: async ({ where }: any) => documents.find((item) => item.id === where.id && item.organizationId === where.organizationId) ?? null,
      update: async ({ where, data }: any) => { const row = documents.find((item) => item.id === where.id)!; Object.assign(row, data); return row; },
      count: async ({ where }: any) => documents.filter((item) => item.organizationId === where.organizationId && item.storageKey === where.storageKey && item.id !== where.id?.not).length,
      delete: async ({ where }: any) => { const index = documents.findIndex((item) => item.id === where.id); const [row] = documents.splice(index, 1); return row; },
    },
    diagnostic: {
      create: async ({ data }: any) => { const row = { createdAt: new Date(), ...data }; diagnostics.push(row); return row; },
      findMany: async () => diagnostics,
      findFirst: async () => null,
    },
    maintenanceCase: {
      create: async ({ data }: any) => { const row = { id: `60000000-0000-4000-8000-${String(maintenanceCases.length + 1).padStart(12, "0")}`, createdAt: new Date(), updatedAt: new Date(), ...data }; maintenanceCases.push(row); return row; },
      findMany: async () => maintenanceCases,
    },
    investigation: {
      create: async ({ data }: any) => { const row = { id: `10000000-0000-4000-8000-${String(investigations.length + 1).padStart(12, "0")}`, status: "DRAFT", ...data }; investigations.push(row); return row; },
      findFirst: async ({ where, include }: any) => {
        const row = investigations.find((item) => item.id === where.id && item.organizationId === where.organizationId);
        if (!row) return null;
        if (include?.machine) return { ...row, machine: rows.find((item) => item.id === row.machineId) };
        if (include?.evidence) return { ...row, evidence: evidence.filter((item) => item.investigationId === row.id) };
        return row;
      },
      findMany: async () => investigations,
      update: async ({ where, data }: any) => { const row = investigations.find((item) => item.id === where.id)!; Object.assign(row, data); return row; },
    },
    investigationEvidence: {
      createMany: async ({ data }: any) => { evidence.push(...data); return { count: data.length }; },
      deleteMany: async ({ where }: any) => {
        const priorCount = evidence.length;
        const remaining = evidence.filter((item) => item.investigationId !== where.investigationId);
        evidence.splice(0, evidence.length, ...remaining);
        return { count: priorCount - remaining.length };
      },
    },
    auditLog: {
      create: async ({ data }: any) => { auditLogs.push(data); return data; },
      findMany: async ({ where }: any) => auditLogs.filter((item) => item.organizationId === where.organizationId),
    },
  };
  db.$transaction = async (operation: (transaction: Record<string, any>) => Promise<unknown>) => operation(db);
  return db as unknown as PrismaClient;
}

async function signedInApp(intelligence?: CoreAppDeps["intelligence"]) {
  const env = loadEnv({ NODE_ENV: "test", DATABASE_URL: "postgresql://u:p@localhost:5432/db", REDIS_URL: "redis://localhost:6379", QDRANT_URL: "http://localhost:6333", INTELLIGENCE_URL: "http://localhost:8000" });
  const repo = new InMemoryAuthRepository(); const mailer = new MemoryMailer();
  const app = createApp({ env, logger: pino({ level: "silent" }), probes: [], core: { prisma: machinePrisma(), intelligence }, auth: { repo, mailer, rateLimiter: new InMemoryRateLimiter(), sessionCache: new NoopSessionCache() } });
  const agent = request.agent(app); const csrf = (await agent.get("/api/v1/auth/csrf")).body.data.csrfToken;
  await agent.post("/api/v1/auth/register").set("x-csrf-token", csrf).send({ email: "admin@core.test", password: "StrongPassword1!", fullName: "Admin", organizationName: "Core Org" });
  const token = mailer.sent.find((message) => message.to === "admin@core.test")!.token;
  await agent.post("/api/v1/auth/verify-email").set("x-csrf-token", csrf).send({ token });
  const login = await agent.post("/api/v1/auth/login").set("x-csrf-token", csrf).send({ email: "admin@core.test", password: "StrongPassword1!" });
  return { agent, csrf: login.body.data.csrfToken as string };
}

describe("core machine API integration", () => {
  it("serves cache analytics as unavailable when Redis has no measurements", async () => {
    const { agent } = await signedInApp();
    for (const path of [
      "/api/v1/analytics/cache",
      "/api/v1/analytics/cache/timeseries?range=7d",
      "/api/v1/analytics/performance",
    ]) {
      const response = await agent.get(path);
      expect(response.status).toBe(200);
      expect(response.body.data).toMatchObject({
        available: false,
        source: "redis",
      });
    }
  });

  it("creates, lists, archives, and returns organization-scoped machine history", async () => {
    const { agent, csrf } = await signedInApp();
    const created = await agent.post("/api/v1/machines").set("x-csrf-token", csrf).send({ name: "Pump Motor A", category: "ELECTRIC_MOTOR", criticality: 4 });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    expect((await agent.get("/api/v1/machines?archived=false")).body.data.total).toBe(1);
    expect((await agent.post(`/api/v1/machines/${id}/archive`).set("x-csrf-token", csrf)).status).toBe(200);
    const history = await agent.get(`/api/v1/machines/${id}/history`);
    expect(history.status).toBe(200);
    expect(history.body.data).toMatchObject({ machineId: id, uploads: [], diagnostics: [], maintenanceCases: [], investigations: [] });
  });

  it("runs a validated model prediction and persists it as an organization-scoped diagnostic", async () => {
    const diagnosticId = "40000000-0000-4000-8000-000000000001";
    let forwarded: Record<string, unknown> | undefined;
    const intelligence = {
      investigate: async () => {
        throw new Error("Investigation should not be called");
      },
      predict: async (payload: Record<string, unknown>) => {
        forwarded = payload;
        return {
          diagnosticId,
          predictedFault: "imbalance" as const,
          classProbabilities: { healthy: 0.1, imbalance: 0.9 },
          confidence: 0.9,
          modelVersion: "test-model",
          featureInformation: { columns: ["rms"] },
          processingTimeMs: 2,
          validationStatus: "valid" as const,
        };
      },
    };
    const { agent, csrf } = await signedInApp(intelligence);
    const machine = await agent.post("/api/v1/machines").set("x-csrf-token", csrf).send({ name: "Test motor", category: "ELECTRIC_MOTOR" });
    const response = await agent.post("/api/v1/diagnostics/predict")
      .set("x-csrf-token", csrf)
      .send({
        machineId: machine.body.data.id,
        signal: Array.from({ length: 2048 }, () => 0),
        samplingFrequencyHz: 2048,
        metadata: {
          rpm: 1800,
          load_pct: 75,
          power_kw: 10,
          age_years: 4,
          temperature_c: 55,
          machine_type: "motor",
          bearing_model: "6205",
          sensor_mount: "drive-end",
        },
      });
    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      id: diagnosticId,
      machineId: machine.body.data.id,
      status: "COMPLETED",
      faultClass: "imbalance",
      confidence: 0.9,
      result: { modelVersion: "test-model" },
    });
    expect(forwarded).toMatchObject({
      samplingFrequencyHz: 2048,
      metadata: { rpm: 1800 },
    });
    expect((await agent.get("/api/v1/diagnostics")).body.data).toHaveLength(1);
  });

  it("scopes document ingestion and retrieval to the authenticated organization", async () => {
    let indexedOrg: string | undefined;
    let searchOrg: string | undefined;
    const intelligence = {
      investigate: async () => { throw new Error("Investigation should not be called"); },
      ingestDocument: async (input: { organizationId: string }) => {
        indexedOrg = input.organizationId;
        return { documentId: "rag-document-1", status: "READY" as const, checksum: "abc123", revision: "1", chunks: 2 };
      },
      searchDocuments: async (input: { organizationId: string }) => {
        searchOrg = input.organizationId;
        return { results: [], insufficientEvidence: true, trustBoundary: "Untrusted reference material" };
      },
    };
    const { agent, csrf } = await signedInApp(intelligence);
    const machine = await agent.post("/api/v1/machines").set("x-csrf-token", csrf).send({ name: "Document scope machine", category: "ELECTRIC_MOTOR" });
    const organizationId = machine.body.data.organizationId as string;
    const upload = await agent.post("/api/v1/documents/ingest")
      .set("x-csrf-token", csrf)
      .set("content-type", "application/octet-stream")
      .set("x-document-title", encodeURIComponent("Service manual"))
      .set("x-document-type", encodeURIComponent("Manual"))
      .set("x-file-name", encodeURIComponent("service.txt"))
      .set("x-file-content-type", "text/csv")
      .set("x-document-metadata", encodeURIComponent(JSON.stringify({ line: "A" })))
      .send(Buffer.from("service data"));

    expect(upload.status).toBe(201);
    expect(upload.body.data).toMatchObject({
      title: "Service manual",
      version: 1,
      ingestionStatus: "READY",
      storageKey: "rag:rag-document-1",
      ingestion: { chunks: 2 },
    });
    expect(indexedOrg).toBe(organizationId);

    const search = await agent.post("/api/v1/documents/search")
      .set("x-csrf-token", csrf)
      .send({ query: "service interval" });
    expect(search.status).toBe(200);
    expect(searchOrg).toBe(organizationId);
  });

  it("deletes the document vectors before removing the document row", async () => {
    const removedVectors: Array<[string, string]> = [];
    const intelligence = {
      investigate: async () => { throw new Error("Investigation should not be called"); },
      ingestDocument: async () => ({ documentId: "rag-document-1", status: "READY" as const, checksum: "abc123", revision: "1", chunks: 2 }),
      deleteDocument: async (documentId: string, organizationId: string) => {
        removedVectors.push([documentId, organizationId]);
        return { documentId, deletedChunks: 2 };
      },
    };
    const { agent, csrf } = await signedInApp(intelligence);
    const upload = await agent.post("/api/v1/documents/ingest")
      .set("x-csrf-token", csrf)
      .set("content-type", "application/octet-stream")
      .set("x-document-title", encodeURIComponent("Service manual"))
      .set("x-document-type", encodeURIComponent("Manual"))
      .set("x-file-name", encodeURIComponent("service.txt"))
      .set("x-file-content-type", "text/csv")
      .send(Buffer.from("service data"));
    expect(upload.status).toBe(201);

    const deleted = await agent.delete(`/api/v1/documents/${upload.body.data.id}`).set("x-csrf-token", csrf);

    expect(deleted.status).toBe(200);
    expect(removedVectors).toEqual([["rag-document-1", upload.body.data.organizationId]]);
    expect((await agent.get("/api/v1/documents?page=1&pageSize=100")).body.data.items).toHaveLength(0);
  });

  it("persists repair outcomes and closes completed maintenance cases", async () => {
    const { agent, csrf } = await signedInApp();
    const machine = await agent.post("/api/v1/machines").set("x-csrf-token", csrf).send({ name: "Case motor", category: "ELECTRIC_MOTOR" });
    const response = await agent.post("/api/v1/maintenance-cases")
      .set("x-csrf-token", csrf)
      .send({
        machineId: machine.body.data.id,
        title: "Bearing replacement",
        description: "Elevated vibration observed",
        resolution: "Bearing replaced and alignment checked",
        status: "RESOLVED",
      });

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      resolution: "Bearing replaced and alignment checked",
      status: "RESOLVED",
    });
    expect(response.body.data.resolvedAt).toBeTruthy();
  });

  it("authenticates, scopes, executes, and persists investigation results", async () => {
    let forwarded: Record<string, unknown> | undefined;
    const result = (investigationId: string): InvestigationResult => ({
      investigationId,
      summary: "Insufficient evidence; abstaining.",
      summaryEvidenceIds: [],
      predictedFault: null,
      predictedFaultEvidenceIds: [],
      supportingEvidence: [],
      contradictingEvidence: [],
      rootCauseHypotheses: [],
      missingInformation: ["A diagnostic record is needed."],
      suggestedInspections: [],
      sourceCitations: [],
      evidence: [{
        evidenceId: "machine:profile",
        sourceType: "machine_profile",
        content: "Machine context",
        citation: { machineId: "machine-id" },
      }],
      limitations: ["Evidence was insufficient."],
      abstained: true,
      requiresHumanApproval: true,
      report: null,
    });
    const intelligence = {
      investigate: async (payload: Record<string, unknown>) => {
        forwarded = payload;
        return result(String(payload["investigationId"]));
      },
    };
    const { agent, csrf } = await signedInApp(intelligence);
    const machine = await agent.post("/api/v1/machines").set("x-csrf-token", csrf).send({ name: "Pump Motor B", category: "ELECTRIC_MOTOR" });
    const investigation = await agent.post("/api/v1/investigations").set("x-csrf-token", csrf).send({
      machineId: machine.body.data.id,
      title: "Vibration investigation",
    });
    const response = await agent.post(`/api/v1/investigations/${investigation.body.data.id}/investigate`)
      .set("x-csrf-token", csrf)
      .send({ query: "Investigate the unusual motor vibration" });

    expect(response.status).toBe(200);
    expect(response.body.data.abstained).toBe(true);
    expect(forwarded).toMatchObject({
      investigationId: investigation.body.data.id,
      organizationId: machine.body.data.organizationId,
      machine: { id: machine.body.data.id },
    });
    const stored = await agent.get(`/api/v1/investigations/${investigation.body.data.id}`);
    expect(stored.body.data).toMatchObject({
      status: "AWAITING_REVIEW",
      summary: "Insufficient evidence; abstaining.",
      result: { abstained: true, requiresHumanApproval: true },
      evidence: [{ evidenceType: "machine_profile" }],
    });
    const bypass = await agent.patch(`/api/v1/investigations/${investigation.body.data.id}/status`)
      .set("x-csrf-token", csrf)
      .send({ status: "APPROVED" });
    expect(bypass.status).toBe(400);
    const approved = await agent.patch(`/api/v1/investigations/${investigation.body.data.id}/approve`)
      .set("x-csrf-token", csrf)
      .send({});
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe("APPROVED");
    const audit = await agent.get("/api/v1/audit-logs");
    expect(audit.body.data).toContainEqual(expect.objectContaining({
      action: "investigation.approve",
      resourceId: investigation.body.data.id,
      outcome: "success",
    }));
  });

  it("issues a QR identity on registration and resolves it for the signed-in organization", async () => {
    const { agent, csrf } = await signedInApp();
    const created = await agent.post("/api/v1/machines").set("x-csrf-token", csrf).send({
      name: "Industrial Motor 01",
      externalId: "FER-MOT-001",
      category: "ELECTRIC_MOTOR",
      location: "Production Unit A",
    });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    // The printed identity is never part of a normal machine read.
    expect(created.body.data.qrToken).toBeUndefined();
    const list = await agent.get("/api/v1/machines");
    expect(list.status).toBe(200);
    expect(list.body.data.items).toContainEqual(expect.objectContaining({ id }));
    expect(list.body.data.items.every((item: Record<string, unknown>) => !("qrToken" in item))).toBe(true);
    const detail = await agent.get(`/api/v1/machines/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.qrToken).toBeUndefined();

    const identity = await agent.get(`/api/v1/machines/${id}/qr`);
    expect(identity.status).toBe(200);
    expect(identity.body.data.qrToken).toMatch(/^[a-f0-9]{64}$/);
    expect(identity.body.data.qrUrl).toContain(`/scan?t=${identity.body.data.qrToken}`);

    const resolved = await agent.get(`/api/v1/machines/qr/resolve?token=${identity.body.data.qrToken}`);
    expect(resolved.status).toBe(200);
    expect(resolved.body.data).toMatchObject({
      machineId: id,
      name: "Industrial Motor 01",
      machineIdentifier: "FER-MOT-001",
    });

    expect((await agent.get(`/api/v1/machines/qr/resolve?token=${"b".repeat(64)}`)).status).toBe(404);
    expect((await agent.get("/api/v1/machines/qr/resolve?token=not-a-token")).status).toBe(400);

    const png = await agent.get(`/api/v1/machines/${id}/qr.png`);
    expect(png.status).toBe(200);
    expect(png.headers["content-type"]).toContain("image/png");
    const pdf = await agent.get(`/api/v1/machines/${id}/qr/label.pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toContain("application/pdf");
  });
});
