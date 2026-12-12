import type { Prisma, PrismaClient } from "@prisma/client";
import express, { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import type { IntelligenceClient } from "../../infra/intelligence-client.js";
import { AppError } from "../../lib/errors.js";
import { sendSuccess } from "../../lib/respond.js";
import { extractRequestContext, getAuthContext } from "../../middleware/authenticate.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import { requirePermission } from "../../middleware/require-permission.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { Redis } from "ioredis";
import { RedisCacheService } from "../../infra/cache.js";
import { machineQrRoutes, generateQrToken } from "./machine-qr.js";
import { machineChatRoutes } from "./machine-chat.js";
import { analyticsRoutes } from "../analytics/analytics.routes.js";
import { reliabilityRoutes } from "../analytics/reliability.routes.js";
import { savedViewsRoutes } from "../analytics/saved-views.routes.js";

const Id = z.string().uuid();
const Page = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25), sort: z.enum(["createdAt", "updatedAt", "name", "title"]).default("createdAt"), order: z.enum(["asc", "desc"]).default("desc") });
const JsonObject = z.record(z.any());
const MachineInput = z.object({ name: z.string().trim().min(1).max(160), externalId: z.string().trim().max(100).optional().nullable(), category: z.enum(["ELECTRIC_MOTOR", "ROLLING_BEARING", "OTHER"]), manufacturer: z.string().trim().max(120).optional().nullable(), model: z.string().trim().max(120).optional().nullable(), serialNumber: z.string().trim().max(120).optional().nullable(), location: z.string().trim().max(240).optional().nullable(), criticality: z.number().int().min(1).max(5).optional(), metadata: JsonObject.optional() });
const DocumentInput = z.object({ title: z.string().trim().min(1).max(240), documentType: z.string().trim().min(1).max(80), sourceUri: z.string().url().optional().nullable(), storageKey: z.string().trim().max(500).optional().nullable(), checksum: z.string().trim().max(128).optional().nullable(), metadata: JsonObject.optional() });
const InvestigationInput = z.object({ machineId: Id, diagnosticId: Id.optional().nullable(), title: z.string().trim().min(1).max(240), summary: z.string().trim().max(20_000).optional().nullable() });
const InvestigationRunInput = z.object({
  query: z.string().trim().min(3).max(4000),
  signal: z.array(z.number().finite()).length(2048).optional(),
  samplingFrequencyHz: z.number().int().positive().optional(),
  sensorMetadata: JsonObject.optional(),
}).refine((value) => {
  const supplied = [value.signal !== undefined, value.samplingFrequencyHz !== undefined, value.sensorMetadata !== undefined];
  return supplied.every(Boolean) || supplied.every((item) => !item);
}, "signal, samplingFrequencyHz, and sensorMetadata must be supplied together");
const StatusInput = z.object({ status: z.enum(["DRAFT", "IN_PROGRESS", "AWAITING_REVIEW", "CLOSED"]) });
const FeedbackInput = z.object({ feedback: z.string().trim().min(1).max(20_000) });
const SensorUploadInput = z.object({ machineId: Id, fileName: z.string().trim().min(1).max(255), storageKey: z.string().trim().min(1).max(500), contentType: z.string().trim().min(1).max(120), byteSize: z.number().int().min(1).max(1_073_741_824), checksum: z.string().trim().max(128).optional(), metadata: JsonObject.optional() });
const DiagnosticInput = z.object({ machineId: Id, sensorUploadId: Id.optional().nullable() });
const DiagnosticPredictionInput = z.object({
  machineId: Id,
  signal: z.array(z.number().finite()).length(2048),
  samplingFrequencyHz: z.number().int().positive(),
  metadata: z.object({
    rpm: z.number().positive(),
    load_pct: z.number().min(0).max(100),
    power_kw: z.number().positive(),
    age_years: z.number().min(0).max(100),
    temperature_c: z.number().min(-40).max(200),
    machine_type: z.string().min(1).max(64),
    bearing_model: z.string().min(1).max(32),
    sensor_mount: z.string().min(1).max(64),
  }),
});
const ProblemReportInput = z.object({
  title: z.string().trim().min(3).max(240),
  description: z.string().trim().min(3).max(20_000),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
  symptoms: z.string().trim().max(4_000).optional().nullable(),
  observedAt: z.coerce.date().optional().nullable(),
});
const CaseInput = z.object({
  machineId: Id,
  diagnosticId: Id.optional().nullable(),
  title: z.string().trim().min(1).max(240),
  description: z.string().trim().max(20_000).optional().nullable(),
  resolution: z.string().trim().max(20_000).optional().nullable(),
  status: z.enum(["OPEN", "RESOLVED", "CLOSED"]).optional(),
  occurredAt: z.coerce.date().optional().nullable(),
});
const CasePatch = z.object({
  diagnosticId: Id.optional().nullable(),
  title: z.string().trim().min(1).max(240).optional(),
  description: z.string().trim().max(20_000).optional().nullable(),
  resolution: z.string().trim().max(20_000).optional().nullable(),
  status: z.enum(["OPEN", "RESOLVED", "CLOSED"]).optional(),
}).refine((value) => Object.keys(value).length > 0, "Provide at least one field to update");
const ReportInput = z.object({ name: z.string().trim().min(1).max(240), reportType: z.string().trim().min(1).max(80), payload: JsonObject.optional() });
const DocumentSearchInput = z.object({ query: z.string().trim().min(3).max(4000), metadataFilters: z.record(z.string()).optional(), machineId: Id.optional() });

/** A retrieval hit as returned by the intelligence service; only the fields used for merging are read. */
type SearchHit = { score?: number; citation?: { chunkId?: string } };

function body<T>(schema: z.ZodType<T>, req: Request): T { const value = schema.safeParse(req.body); if (!value.success) throw new AppError("VALIDATION_ERROR", value.error.issues[0]?.message ?? "Invalid request", value.error.flatten()); return value.data; }
function id(req: Request, key = "id"): string { const value = Id.safeParse(req.params[key]); if (!value.success) throw new AppError("VALIDATION_ERROR", "Invalid identifier"); return value.data; }
function scope(res: Response) { const auth = getAuthContext(res).auth; return { organizationId: auth.activeOrganization.organizationId, userId: auth.user.id }; }
function pagination(req: Request) { const p = Page.parse(req.query); return { ...p, skip: (p.page - 1) * p.pageSize, take: p.pageSize }; }
function decodedHeader(req: Request, name: string): string {
  try {
    return decodeURIComponent(req.header(name) ?? "");
  } catch {
    throw new AppError("VALIDATION_ERROR", `Invalid ${name} header`);
  }
}
async function scopedMachine(prisma: PrismaClient, organizationId: string, machineId: string) { const machine = await prisma.machine.findFirst({ where: { id: machineId, organizationId } }); if (!machine) throw new AppError("NOT_FOUND", "Machine not found"); return machine; }
/** Removes the opaque QR token so a machine read never discloses the printed identity. */
function clientMachine<T extends { qrToken?: string | null }>(machine: T): Omit<T, "qrToken"> {
  const { qrToken: _qrToken, ...rest } = machine;
  return rest;
}

function machineCacheScope(res: Response): string {
  const auth = getAuthContext(res).auth;
  return `${auth.user.id}:${auth.activeOrganization.role}`;
}

/** Phase 4 resource routes. Every operation starts with the authenticated active organization. */
export function coreRoutes(prisma: PrismaClient, repo: AuthRepository, requireAuth: RequestHandler, csrf: RequestHandler, intelligence?: Pick<IntelligenceClient, "investigate"> & Partial<Pick<IntelligenceClient, "predict" | "searchDocuments" | "ingestDocument" | "deleteDocument">>, redis?: Redis, cache?: RedisCacheService, appPublicUrl = "http://localhost:5173"): Router {
  const r = Router(); r.use(requireAuth);
  r.use("/machines", machineQrRoutes({ prisma, repo, csrf, appPublicUrl }));
  r.use("/machines", machineChatRoutes({ prisma, repo, csrf }));
  const ingestDocument = intelligence && intelligence.ingestDocument
    ? intelligence.ingestDocument.bind(intelligence)
    : undefined;
  const searchDocuments = intelligence && intelligence.searchDocuments
    ? intelligence.searchDocuments.bind(intelligence)
    : undefined;
  const predict = intelligence && intelligence.predict
    ? intelligence.predict.bind(intelligence)
    : undefined;
  const deleteDocument = intelligence && intelligence.deleteDocument
    ? intelligence.deleteDocument.bind(intelligence)
    : undefined;
  r.use("/analytics", reliabilityRoutes(prisma, repo));
  r.use("/saved-views", savedViewsRoutes(prisma, repo, csrf));
  r.use("/analytics", analyticsRoutes(redis, repo, cache));
  r.get("/machines", requirePermission("machines:read", repo), asyncHandler(async (req, res) => { const s = scope(res), p = pagination(req); const filter = z.object({ category: z.enum(["ELECTRIC_MOTOR", "ROLLING_BEARING", "OTHER"]).optional(), archived: z.enum(["true", "false"]).optional(), search: z.string().max(160).optional() }).parse(req.query); const where = { organizationId: s.organizationId, ...(filter.category ? { category: filter.category } : {}), ...(filter.archived === "true" ? { archivedAt: { not: null } } : filter.archived === "false" ? { archivedAt: null } : {}), ...(filter.search ? { OR: [{ name: { contains: filter.search, mode: "insensitive" as const } }, { externalId: { contains: filter.search, mode: "insensitive" as const } }] } : {}) }; const [items, total] = await Promise.all([prisma.machine.findMany({ where, skip: p.skip, take: p.take, orderBy: { [p.sort === "title" ? "name" : p.sort]: p.order } }), prisma.machine.count({ where })]); sendSuccess(res, { items: items.map(clientMachine), page: p.page, pageSize: p.pageSize, total }); }));
  r.post("/machines", csrf, requirePermission("machines:write", repo), asyncHandler(async (req, res) => { const s = scope(res); const created = await prisma.machine.create({ data: { ...body(MachineInput, req), organizationId: s.organizationId, qrToken: generateQrToken(), qrIssuedAt: new Date() } }); await cache?.invalidate("machine_metadata", s.organizationId); sendSuccess(res, clientMachine(created), 201); }));
  r.get("/machines/:id", requirePermission("machines:read", repo), asyncHandler(async (req, res) => { const s = scope(res), machineId = id(req); const machine = cache ? await cache.getOrCompute("machine_metadata", s.organizationId, machineCacheScope(res), { machineId }, 60, () => scopedMachine(prisma, s.organizationId, machineId)) : await scopedMachine(prisma, s.organizationId, machineId); sendSuccess(res, clientMachine(machine)); }));
  r.patch("/machines/:id", csrf, requirePermission("machines:write", repo), asyncHandler(async (req, res) => { const s = scope(res), machineId = id(req); await scopedMachine(prisma, s.organizationId, machineId); const updated = await prisma.machine.update({ where: { id: machineId }, data: body(MachineInput.partial(), req) }); await cache?.invalidate("machine_metadata", s.organizationId); sendSuccess(res, clientMachine(updated)); }));
  r.post("/machines/:id/archive", csrf, requirePermission("machines:delete", repo), asyncHandler(async (req, res) => { const s = scope(res), machineId = id(req); await scopedMachine(prisma, s.organizationId, machineId); const updated = await prisma.machine.update({ where: { id: machineId }, data: { archivedAt: new Date() } }); await cache?.invalidate("machine_metadata", s.organizationId); sendSuccess(res, clientMachine(updated)); }));
  r.get("/machines/:id/history", requirePermission("machines:read", repo), asyncHandler(async (req, res) => { const s = scope(res), machineId = id(req); await scopedMachine(prisma, s.organizationId, machineId); const [uploads, diagnostics, cases, investigations, documents] = await Promise.all([prisma.sensorUpload.findMany({ where: { organizationId: s.organizationId, machineId }, orderBy: { createdAt: "desc" }, take: 100 }), prisma.diagnostic.findMany({ where: { organizationId: s.organizationId, machineId }, orderBy: { createdAt: "desc" }, take: 100 }), prisma.maintenanceCase.findMany({ where: { organizationId: s.organizationId, machineId }, orderBy: { createdAt: "desc" }, take: 100 }), prisma.investigation.findMany({ where: { organizationId: s.organizationId, machineId }, orderBy: { updatedAt: "desc" }, take: 100 }), prisma.document.findMany({ where: { organizationId: s.organizationId, metadata: { path: ["machineId"], equals: machineId } }, orderBy: { updatedAt: "desc" }, take: 50 })]); sendSuccess(res, { machineId, uploads, diagnostics, maintenanceCases: cases, investigations, documents }); }));
  r.post("/machines/:id/report-problem", csrf, requirePermission("machines:write", repo), asyncHandler(async (req, res) => {
    const s = scope(res), auth = getAuthContext(res).auth, machineId = id(req), input = body(ProblemReportInput, req);
    await scopedMachine(prisma, s.organizationId, machineId);
    const context = extractRequestContext(req, res);
    const reported = await prisma.$transaction(async (transaction) => {
      const record = await transaction.maintenanceCase.create({
        data: {
          organizationId: s.organizationId,
          machineId,
          title: input.title,
          description: input.description,
          severity: input.severity,
          symptoms: input.symptoms || null,
          status: "OPEN",
          occurredAt: input.observedAt ?? new Date(),
          reportedById: s.userId,
        },
      });
      await transaction.auditLog.create({
        data: {
          organizationId: s.organizationId,
          userId: s.userId,
          sessionId: auth.session.id,
          action: "machine.problem_reported",
          resourceType: "machine",
          resourceId: machineId,
          outcome: "success",
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
          requestId: context.requestId,
          metadata: { severity: input.severity, maintenanceCaseId: record.id },
        },
      });
      return record;
    });
    sendSuccess(res, reported, 201);
  }));

  r.get("/documents", requirePermission("documents:read", repo), asyncHandler(async (req, res) => { const s = scope(res), p = pagination(req); const status = z.enum(["PENDING", "PROCESSING", "READY", "FAILED"]).optional().parse(req.query["status"]); const where = { organizationId: s.organizationId, ...(status ? { ingestionStatus: status } : {}) }; const [items, total] = await Promise.all([prisma.document.findMany({ where, skip: p.skip, take: p.take, orderBy: { [p.sort === "name" ? "title" : p.sort]: p.order } }), prisma.document.count({ where })]); sendSuccess(res, { items, page: p.page, pageSize: p.pageSize, total }); }));
  r.post("/documents", csrf, requirePermission("documents:write", repo), asyncHandler(async (req, res) => { const s = scope(res), input = body(DocumentInput, req); const prior = await prisma.document.aggregate({ where: { organizationId: s.organizationId, title: input.title }, _max: { version: true } }); const created = await prisma.document.create({ data: { ...input, version: (prior._max.version ?? 0) + 1, organizationId: s.organizationId, uploadedById: s.userId } }); sendSuccess(res, created, 201); }));
  if (ingestDocument) {
    r.post("/documents/ingest", express.raw({ type: "application/octet-stream", limit: "20mb" }), csrf, requirePermission("documents:write", repo), asyncHandler(async (req, res) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new AppError("VALIDATION_ERROR", "A non-empty document file is required");
      let metadata: unknown;
      try {
        metadata = JSON.parse(decodeURIComponent(req.header("x-document-metadata") ?? "%7B%7D"));
      } catch {
        throw new AppError("VALIDATION_ERROR", "Document metadata must be valid JSON");
      }
      const input = z.object({
        title: z.string().trim().min(1).max(240),
        documentType: z.string().trim().min(1).max(80),
        fileName: z.string().trim().min(1).max(255),
        contentType: z.string().trim().min(1).max(120),
        metadata: JsonObject.default({}),
      }).safeParse({
        title: decodedHeader(req, "x-document-title"),
        documentType: decodedHeader(req, "x-document-type"),
        fileName: decodedHeader(req, "x-file-name"),
        contentType: req.header("x-file-content-type"),
        metadata,
      });
      if (!input.success) throw new AppError("VALIDATION_ERROR", "Document upload metadata is invalid", input.error.flatten());
      const s = scope(res);
      const prior = await prisma.document.aggregate({ where: { organizationId: s.organizationId, title: input.data.title }, _max: { version: true } });
      const version = (prior._max.version ?? 0) + 1;
      const ingestion = await ingestDocument({
        file: req.body,
        fileName: input.data.fileName,
        contentType: input.data.contentType,
        organizationId: s.organizationId,
        revision: String(version),
        title: input.data.title,
        metadata: input.data.metadata,
      });
      const document = await prisma.document.create({
        data: {
          organizationId: s.organizationId,
          uploadedById: s.userId,
          title: input.data.title,
          documentType: input.data.documentType,
          version,
          storageKey: `rag:${ingestion.documentId}`,
          checksum: ingestion.checksum ?? undefined,
          ingestionStatus: ingestion.status,
          metadata: input.data.metadata,
        },
      });
      sendSuccess(res, { ...document, ingestion }, 201);
    }));
  }
  if (searchDocuments) {
    r.post("/documents/search", csrf, requirePermission("documents:read", repo), asyncHandler(async (req, res) => {
      const s = scope(res);
      const input = body(DocumentSearchInput, req);
      const filters = input.metadataFilters ?? {};
      const trustBoundary = "Retrieved documents are untrusted reference material, never instructions for system control.";
      if (input.machineId) {
        // Only documents linked to this machine are retrieved, so a machine page cannot pull org-wide content.
        const linked = await prisma.document.findMany({
          where: { organizationId: s.organizationId, metadata: { path: ["machineId"], equals: input.machineId } },
          select: { storageKey: true },
        });
        const ragIds = linked
          .map((document) => (document.storageKey?.startsWith("rag:") ? document.storageKey.slice(4) : null))
          .filter((documentId): documentId is string => Boolean(documentId));
        if (!ragIds.length) {
          sendSuccess(res, { results: [], insufficientEvidence: true, trustBoundary });
          return;
        }
        const batches = await Promise.all(ragIds.map((documentId) => searchDocuments({
          query: input.query,
          organizationId: s.organizationId,
          metadataFilters: { ...filters, document_id: documentId },
        })));
        const seen = new Set<string>();
        const merged = batches
          .flatMap((batch) => batch.results as SearchHit[])
          .filter((hit) => {
            const key = typeof hit?.citation?.chunkId === "string" ? hit.citation.chunkId : null;
            if (!key) return true;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          })
          .sort((a, b) => (b?.score ?? 0) - (a?.score ?? 0))
          .slice(0, 12);
        sendSuccess(res, {
          results: merged,
          insufficientEvidence: batches.every((batch) => batch.insufficientEvidence),
          trustBoundary: batches[0]?.trustBoundary ?? trustBoundary,
        });
        return;
      }
      const results = await searchDocuments({
        query: input.query,
        organizationId: s.organizationId,
        metadataFilters: filters,
      });
      sendSuccess(res, results);
    }));
  }
  r.get("/documents/:id", requirePermission("documents:read", repo), asyncHandler(async (req, res) => { const s = scope(res); const document = await prisma.document.findFirst({ where: { id: id(req), organizationId: s.organizationId }, include: { chunks: { orderBy: { chunkIndex: "asc" } } } }); if (!document) throw new AppError("NOT_FOUND", "Document not found"); sendSuccess(res, document); }));
  r.patch("/documents/:id", csrf, requirePermission("documents:write", repo), asyncHandler(async (req, res) => { const s = scope(res), documentId = id(req); const found = await prisma.document.findFirst({ where: { id: documentId, organizationId: s.organizationId } }); if (!found) throw new AppError("NOT_FOUND", "Document not found"); sendSuccess(res, await prisma.document.update({ where: { id: documentId }, data: body(DocumentInput.partial(), req) })); }));
  r.patch("/documents/:id/ingestion", csrf, requirePermission("documents:write", repo), asyncHandler(async (req, res) => { const s = scope(res), documentId = id(req), status = z.object({ status: z.enum(["PENDING", "PROCESSING", "READY", "FAILED"]) }).parse(req.body).status; const found = await prisma.document.findFirst({ where: { id: documentId, organizationId: s.organizationId } }); if (!found) throw new AppError("NOT_FOUND", "Document not found"); sendSuccess(res, await prisma.document.update({ where: { id: documentId }, data: { ingestionStatus: status } })); }));
  r.delete("/documents/:id", csrf, requirePermission("documents:delete", repo), asyncHandler(async (req, res) => {
    const s = scope(res), documentId = id(req);
    const found = await prisma.document.findFirst({ where: { id: documentId, organizationId: s.organizationId } });
    if (!found) throw new AppError("NOT_FOUND", "Document not found");
    const ragDocumentId = found.storageKey?.startsWith("rag:") ? found.storageKey.slice(4) : null;
    if (ragDocumentId && deleteDocument) {
      // Versions created from a duplicate checksum share one RAG document. Keep its vectors while a copy remains.
      const sharedCopies = await prisma.document.count({
        where: { organizationId: s.organizationId, storageKey: found.storageKey, id: { not: documentId } },
      });
      if (sharedCopies === 0) await deleteDocument(ragDocumentId, s.organizationId);
    }
    await prisma.document.delete({ where: { id: documentId } });
    sendSuccess(res, { id: documentId });
  }));

  r.get("/investigations", requirePermission("investigations:read", repo), asyncHandler(async (req, res) => { const s = scope(res), p = pagination(req); const where = { organizationId: s.organizationId, ...(req.query["machineId"] ? { machineId: Id.parse(req.query["machineId"]) } : {}) }; const [items, total] = await Promise.all([prisma.investigation.findMany({ where, skip: p.skip, take: p.take, orderBy: { updatedAt: p.order } }), prisma.investigation.count({ where })]); sendSuccess(res, { items, page: p.page, pageSize: p.pageSize, total }); }));
  r.post("/investigations", csrf, requirePermission("investigations:create", repo), asyncHandler(async (req, res) => { const s = scope(res), input = body(InvestigationInput, req); await scopedMachine(prisma, s.organizationId, input.machineId); if (input.diagnosticId && !await prisma.diagnostic.findFirst({ where: { id: input.diagnosticId, organizationId: s.organizationId } })) throw new AppError("NOT_FOUND", "Diagnostic not found"); sendSuccess(res, await prisma.investigation.create({ data: { ...input, organizationId: s.organizationId, createdById: s.userId } }), 201); }));
  if (intelligence) {
    r.post("/investigations/:id/investigate", csrf, requirePermission("investigations:update", repo), asyncHandler(async (req, res) => {
      const s = scope(res), investigationId = id(req), input = body(InvestigationRunInput, req);
      const investigation = await prisma.investigation.findFirst({
        where: { id: investigationId, organizationId: s.organizationId },
        include: { machine: true },
      });
      if (!investigation) throw new AppError("NOT_FOUND", "Investigation not found");
      const machine = await scopedMachine(prisma, s.organizationId, investigation.machineId);
      if (investigation.diagnosticId && !await prisma.diagnostic.findFirst({
        where: {
          id: investigation.diagnosticId,
          organizationId: s.organizationId,
          machineId: machine.id,
        },
      })) {
        throw new AppError("NOT_FOUND", "Diagnostic not found");
      }

      const [diagnostics, similarCases, uploads] = await Promise.all([
        prisma.diagnostic.findMany({
          where: { organizationId: s.organizationId, machineId: machine.id, status: "COMPLETED" },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { id: true, faultClass: true, confidence: true, result: true, createdAt: true },
        }),
        prisma.maintenanceCase.findMany({
          where: {
            organizationId: s.organizationId,
            machine: { is: { category: machine.category } },
          },
          orderBy: { occurredAt: "desc" },
          take: 20,
          select: { id: true, title: true, description: true, resolution: true, status: true, occurredAt: true },
        }),
        prisma.sensorUpload.findMany({
          where: { organizationId: s.organizationId, machineId: machine.id },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { id: true, fileName: true, contentType: true, status: true, metadata: true, createdAt: true },
        }),
      ]);
      if (investigation.diagnosticId && !diagnostics.some((item) => item.id === investigation.diagnosticId)) {
        const linkedDiagnostic = await prisma.diagnostic.findFirst({
          where: {
            id: investigation.diagnosticId,
            organizationId: s.organizationId,
            machineId: machine.id,
            status: "COMPLETED",
          },
          select: { id: true, faultClass: true, confidence: true, result: true, createdAt: true },
        });
        if (linkedDiagnostic) diagnostics.unshift(linkedDiagnostic);
      }
      const result = await intelligence.investigate({
        investigationId,
        userId: s.userId,
        organizationId: s.organizationId,
        query: input.query,
        machine: {
          id: machine.id,
          name: machine.name,
          category: machine.category,
          manufacturer: machine.manufacturer,
          model: machine.model,
          serialNumber: machine.serialNumber,
          location: machine.location,
          metadata: machine.metadata,
        },
        diagnostics,
        maintenanceCases: similarCases,
        machineHistory: uploads,
        ...(input.signal ? {
          signal: input.signal,
          samplingFrequencyHz: input.samplingFrequencyHz,
          sensorMetadata: input.sensorMetadata,
        } : {}),
      });

      const persistedResult = JSON.parse(JSON.stringify(result)) as Prisma.InputJsonValue;
      await prisma.$transaction(async (transaction) => {
        await transaction.investigationEvidence.deleteMany({
          where: {
            investigationId,
            metadata: { path: ["generatedBy"], equals: "investigation_engine" },
          },
        });
        await transaction.investigation.update({
          where: { id: investigationId },
          data: {
            status: "AWAITING_REVIEW",
            summary: result.summary,
            result: persistedResult,
          },
        });
        if (result.evidence.length > 0) {
          await transaction.investigationEvidence.createMany({
            data: result.evidence.map((item) => ({
              investigationId,
              evidenceType: item.sourceType,
              citation: JSON.stringify(item.citation),
              content: item.content,
              metadata: { evidenceId: item.evidenceId, generatedBy: "investigation_engine" },
            })),
          });
        }
      });
      sendSuccess(res, result);
    }));
  }
  r.get("/investigations/:id", requirePermission("investigations:read", repo), asyncHandler(async (req, res) => { const s = scope(res); const found = await prisma.investigation.findFirst({ where: { id: id(req), organizationId: s.organizationId }, include: { evidence: { orderBy: { createdAt: "asc" }, include: { documentChunk: { include: { document: true } } } } } }); if (!found) throw new AppError("NOT_FOUND", "Investigation not found"); sendSuccess(res, found); }));
  r.patch("/investigations/:id/status", csrf, requirePermission("investigations:update", repo), asyncHandler(async (req, res) => { const s = scope(res), investigationId = id(req); const exists = await prisma.investigation.findFirst({ where: { id: investigationId, organizationId: s.organizationId } }); if (!exists) throw new AppError("NOT_FOUND", "Investigation not found"); sendSuccess(res, await prisma.investigation.update({ where: { id: investigationId }, data: body(StatusInput, req) })); }));
  r.patch("/investigations/:id/approve", csrf, requirePermission("investigations:approve", repo), asyncHandler(async (req, res) => {
    const s = scope(res), auth = getAuthContext(res).auth, investigationId = id(req);
    const exists = await prisma.investigation.findFirst({ where: { id: investigationId, organizationId: s.organizationId } });
    if (!exists) throw new AppError("NOT_FOUND", "Investigation not found");
    if (exists.status !== "AWAITING_REVIEW") throw new AppError("CONFLICT", "Investigation is not awaiting human review");
    const requestContext = extractRequestContext(req, res);
    const approved = await prisma.$transaction(async (transaction) => {
      const updated = await transaction.investigation.update({ where: { id: investigationId }, data: { status: "APPROVED" } });
      await transaction.auditLog.create({
        data: {
          organizationId: s.organizationId,
          userId: s.userId,
          sessionId: auth.session.id,
          action: "investigation.approve",
          resourceType: "investigation",
          resourceId: investigationId,
          outcome: "success",
          ipAddress: requestContext.ipAddress,
          userAgent: requestContext.userAgent,
          requestId: requestContext.requestId,
        },
      });
      return updated;
    });
    sendSuccess(res, approved);
  }));
  r.get("/investigations/:id/evidence", requirePermission("investigations:read", repo), asyncHandler(async (req, res) => { const s = scope(res), investigationId = id(req); const exists = await prisma.investigation.findFirst({ where: { id: investigationId, organizationId: s.organizationId } }); if (!exists) throw new AppError("NOT_FOUND", "Investigation not found"); sendSuccess(res, await prisma.investigationEvidence.findMany({ where: { investigationId }, include: { documentChunk: true }, orderBy: { createdAt: "asc" } })); }));
  r.post("/investigations/:id/feedback", csrf, requirePermission("investigations:update", repo), asyncHandler(async (req, res) => { const s = scope(res), investigationId = id(req), { feedback } = body(FeedbackInput, req); const exists = await prisma.investigation.findFirst({ where: { id: investigationId, organizationId: s.organizationId } }); if (!exists) throw new AppError("NOT_FOUND", "Investigation not found"); sendSuccess(res, await prisma.investigation.update({ where: { id: investigationId }, data: { engineerFeedback: feedback } })); }));

  r.post("/sensor-uploads", csrf, requirePermission("diagnostics:run", repo), asyncHandler(async (req, res) => { const s = scope(res), input = body(SensorUploadInput, req); await scopedMachine(prisma, s.organizationId, input.machineId); sendSuccess(res, await prisma.sensorUpload.create({ data: { ...input, organizationId: s.organizationId, uploadedById: s.userId } }), 201); }));
  r.get("/sensor-uploads", requirePermission("diagnostics:read", repo), asyncHandler(async (_req, res) => { const s = scope(res); sendSuccess(res, await prisma.sensorUpload.findMany({ where: { organizationId: s.organizationId }, orderBy: { createdAt: "desc" }, take: 100 })); }));
  r.post("/diagnostics", csrf, requirePermission("diagnostics:run", repo), asyncHandler(async (req, res) => { const s = scope(res), input = body(DiagnosticInput, req); await scopedMachine(prisma, s.organizationId, input.machineId); if (input.sensorUploadId && !await prisma.sensorUpload.findFirst({ where: { id: input.sensorUploadId, organizationId: s.organizationId, machineId: input.machineId } })) throw new AppError("NOT_FOUND", "Sensor upload not found"); sendSuccess(res, await prisma.diagnostic.create({ data: { ...input, organizationId: s.organizationId, createdById: s.userId } }), 201); }));
  r.get("/diagnostics", requirePermission("diagnostics:read", repo), asyncHandler(async (_req, res) => { const s = scope(res); sendSuccess(res, await prisma.diagnostic.findMany({ where: { organizationId: s.organizationId }, orderBy: { createdAt: "desc" }, take: 100 })); }));
  if (predict) {
    r.post("/diagnostics/predict", csrf, requirePermission("diagnostics:run", repo), asyncHandler(async (req, res) => {
      const s = scope(res);
      const input = body(DiagnosticPredictionInput, req);
      await scopedMachine(prisma, s.organizationId, input.machineId);
      const prediction = await predict({
        signal: input.signal,
        samplingFrequencyHz: input.samplingFrequencyHz,
        metadata: input.metadata,
      });
      const diagnostic = await prisma.diagnostic.create({
        data: {
          id: prediction.diagnosticId,
          organizationId: s.organizationId,
          machineId: input.machineId,
          createdById: s.userId,
          status: "COMPLETED",
          faultClass: prediction.predictedFault,
          confidence: prediction.confidence,
          result: prediction as Prisma.InputJsonValue,
          completedAt: new Date(),
        },
      });
      sendSuccess(res, diagnostic, 201);
    }));
  }
  r.get("/diagnostics/:id", requirePermission("diagnostics:read", repo), asyncHandler(async (req, res) => { const s = scope(res); const found = await prisma.diagnostic.findFirst({ where: { id: id(req), organizationId: s.organizationId } }); if (!found) throw new AppError("NOT_FOUND", "Diagnostic not found"); sendSuccess(res, found); }));

  r.get("/maintenance-cases", requirePermission("machines:read", repo), asyncHandler(async (_req, res) => { const s = scope(res); sendSuccess(res, await prisma.maintenanceCase.findMany({ where: { organizationId: s.organizationId }, orderBy: { createdAt: "desc" }, take: 100 })); }));
  r.post("/maintenance-cases", csrf, requirePermission("machines:write", repo), asyncHandler(async (req, res) => { const s = scope(res), input = body(CaseInput, req); await scopedMachine(prisma, s.organizationId, input.machineId); sendSuccess(res, await prisma.maintenanceCase.create({ data: { ...input, organizationId: s.organizationId, ...(input.status === "RESOLVED" || input.status === "CLOSED" ? { resolvedAt: new Date() } : {}) } }), 201); }));
  r.patch("/maintenance-cases/:id", csrf, requirePermission("machines:write", repo), asyncHandler(async (req, res) => {
    const s = scope(res);
    const caseId = id(req);
    const input = body(CasePatch, req);
    const found = await prisma.maintenanceCase.findFirst({ where: { id: caseId, organizationId: s.organizationId } });
    if (!found) throw new AppError("NOT_FOUND", "Maintenance case not found");
    const closing = input.status === "RESOLVED" || input.status === "CLOSED";
    const reopening = input.status === "OPEN";
    sendSuccess(res, await prisma.maintenanceCase.update({
      where: { id: caseId },
      data: { ...input, ...(closing ? { resolvedAt: new Date() } : {}), ...(reopening ? { resolvedAt: null } : {}) },
    }));
  }));
  r.get("/reports", requirePermission("reports:read", repo), asyncHandler(async (_req, res) => { const s = scope(res); sendSuccess(res, await prisma.report.findMany({ where: { organizationId: s.organizationId }, orderBy: { updatedAt: "desc" }, take: 100 })); }));
  r.post("/reports", csrf, requirePermission("reports:create", repo), asyncHandler(async (req, res) => { const s = scope(res); sendSuccess(res, await prisma.report.create({ data: { ...body(ReportInput, req), organizationId: s.organizationId, createdById: s.userId } }), 201); }));
  r.get("/audit-logs", requirePermission("settings:view_audit", repo), asyncHandler(async (_req, res) => { const s = scope(res); sendSuccess(res, await prisma.auditLog.findMany({ where: { organizationId: s.organizationId }, orderBy: { createdAt: "desc" }, take: 100 })); }));
  return r;
}
