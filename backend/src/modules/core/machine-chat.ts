import type { Prisma, PrismaClient } from "@prisma/client";
import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { sendSuccess } from "../../lib/respond.js";
import { getAuthContext } from "../../middleware/authenticate.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import { requirePermission } from "../../middleware/require-permission.js";
import type { AuthRepository } from "../auth/auth.repository.js";

/**
 * Machine chat history.
 *
 * An investigation and an assistant answer both run through the existing investigation
 * workflow: this module only stores the conversation so an engineer can return to it later.
 * History is private to one user and one machine, inside the active organization.
 */

const THREADS = ["INVESTIGATION", "ASSISTANT"] as const;
export type ChatThreadKind = (typeof THREADS)[number];

const Id = z.string().uuid();
const ThreadQuery = z.object({ thread: z.enum(THREADS) });
const SaveChatInput = z.object({
  thread: z.enum(THREADS),
  message: z.string().trim().min(1).max(4000),
  role: z.enum(["USER", "ASSISTANT"]).optional(),
  investigationId: Id.optional(),
});

const StoredResultSchema = z.object({
  summary: z.string(),
  predictedFault: z.string().nullable().optional(),
  rootCauseHypotheses: z.array(z.object({ finding: z.string(), uncertainty: z.string().optional() })).default([]),
  suggestedInspections: z.array(z.object({ finding: z.string() })).default([]),
  missingInformation: z.array(z.string()).default([]),
  limitations: z.array(z.string()).default([]),
  abstained: z.boolean().default(false),
  evidence: z.array(z.object({
    sourceType: z.string(),
    content: z.string(),
    citation: z.record(z.unknown()),
  })).default([]),
}).passthrough();

function machineIdOf(req: Request): string {
  const parsed = Id.safeParse(req.params["id"]);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid machine identifier");
  return parsed.data;
}

function threadOf(req: Request): ChatThreadKind {
  const parsed = ThreadQuery.safeParse(req.query);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Unknown chat thread");
  return parsed.data.thread;
}

function textOf(citation: Record<string, unknown>, key: string): string | null {
  const value = citation[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Turns a stored investigation result into the assistant reply text. */
function answerText(result: z.infer<typeof StoredResultSchema>): string {
  const lines = [result.summary.trim()];
  if (result.abstained) lines.push("The knowledge library does not hold enough evidence for a confident answer. Confirm the fault by inspection.");
  if (result.rootCauseHypotheses.length) {
    lines.push("", "Possible causes:");
    for (const item of result.rootCauseHypotheses) {
      lines.push(`- ${item.finding}${item.uncertainty ? ` (${item.uncertainty})` : ""}`);
    }
  }
  if (result.suggestedInspections.length) {
    lines.push("", "Checks to run:");
    for (const item of result.suggestedInspections) lines.push(`- ${item.finding}`);
  }
  if (result.missingInformation.length) {
    lines.push("", "Still missing:");
    for (const item of result.missingInformation) lines.push(`- ${item}`);
  }
  if (result.limitations.length) lines.push("", `Limits: ${result.limitations.join(" ")}`);
  return lines.join("\n");
}

function citationsOf(result: z.infer<typeof StoredResultSchema>) {
  const seen = new Set<string>();
  const citations: { documentTitle: string | null; page: number | null; section: string | null; sourceType: string }[] = [];
  for (const item of result.evidence) {
    const title = textOf(item.citation, "documentTitle") ?? textOf(item.citation, "title");
    const pageValue = item.citation["pageNumber"];
    const page = typeof pageValue === "number" ? pageValue : null;
    const section = textOf(item.citation, "section");
    const key = `${title ?? ""}|${page ?? ""}|${section ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    citations.push({ documentTitle: title, page, section, sourceType: item.sourceType });
  }
  return citations.slice(0, 8);
}

export interface MachineChatDeps {
  prisma: PrismaClient;
  repo: AuthRepository;
  csrf: RequestHandler;
}

/** Machine chat routes. Mounted under the authenticated core router. */
export function machineChatRoutes({ prisma, repo, csrf }: MachineChatDeps): Router {
  const router = Router();

  router.get("/:id/chat", requirePermission("investigations:read", repo), asyncHandler(async (req, res) => {
    const auth = getAuthContext(res).auth;
    const organizationId = auth.activeOrganization.organizationId;
    const machineId = machineIdOf(req);
    const thread = threadOf(req);
    const machine = await prisma.machine.findFirst({ where: { id: machineId, organizationId }, select: { id: true } });
    if (!machine) throw new AppError("NOT_FOUND", "Machine not found");

    const messages = await prisma.machineChatMessage.findMany({
      where: { organizationId, machineId, userId: auth.user.id, thread },
      orderBy: { createdAt: "asc" },
      take: 300,
    });
    sendSuccess(res, {
      messages: messages.map((message) => ({
        id: message.id,
        thread: message.thread,
        role: message.role,
        content: message.content,
        metadata: message.metadata,
        createdAt: message.createdAt.toISOString(),
      })),
    });
  }));

  router.post("/:id/chat", csrf, requirePermission("investigations:create", repo), asyncHandler(async (req, res) => {
    const auth = getAuthContext(res).auth;
    const organizationId = auth.activeOrganization.organizationId;
    const machineId = machineIdOf(req);
    const input = SaveChatInput.safeParse(req.body);
    if (!input.success) throw new AppError("VALIDATION_ERROR", input.error.issues[0]?.message ?? "Invalid chat message");
    const machine = await prisma.machine.findFirst({ where: { id: machineId, organizationId }, select: { id: true } });
    if (!machine) throw new AppError("NOT_FOUND", "Machine not found");

    const role = input.data.role;

    // Save a single message when a role is given, so a question can be persisted
    // immediately on send, before the investigation run completes.
    if (role === "USER") {
      const userMessage = await prisma.machineChatMessage.create({
        data: { organizationId, machineId, userId: auth.user.id, thread: input.data.thread, role: "USER", content: input.data.message },
      });
      sendSuccess(res, {
        messages: [{
          id: userMessage.id,
          thread: userMessage.thread,
          role: userMessage.role,
          content: userMessage.content,
          metadata: userMessage.metadata,
          createdAt: userMessage.createdAt.toISOString(),
        }],
        investigationId: null,
      }, 201);
      return;
    }

    if (role === "ASSISTANT") {
      let content = "The answer could not be recorded. Run the question again.";
      let metadata: Prisma.InputJsonObject = {};
      if (input.data.investigationId) {
        const investigation = await prisma.investigation.findFirst({
          where: { id: input.data.investigationId, organizationId, machineId },
        });
        if (!investigation) throw new AppError("NOT_FOUND", "Investigation not found");
        const parsed = StoredResultSchema.safeParse(investigation.result);
        if (parsed.success) {
          content = answerText(parsed.data);
          metadata = {
            investigationId: investigation.id,
            abstained: parsed.data.abstained,
            citations: citationsOf(parsed.data),
          };
        } else {
          metadata = { investigationId: investigation.id };
        }
      }
      const assistantMessage = await prisma.machineChatMessage.create({
        data: { organizationId, machineId, userId: auth.user.id, thread: input.data.thread, role: "ASSISTANT", content, metadata },
      });
      sendSuccess(res, {
        messages: [{
          id: assistantMessage.id,
          thread: assistantMessage.thread,
          role: assistantMessage.role,
          content: assistantMessage.content,
          metadata: assistantMessage.metadata,
          createdAt: assistantMessage.createdAt.toISOString(),
        }],
        investigationId: input.data.investigationId ?? null,
      }, 201);
      return;
    }

    // Legacy: save the question and the answer together.
    let content = "The answer could not be recorded. Run the question again.";
    let metadata: Prisma.InputJsonObject = {};

    if (input.data.investigationId) {
      const investigation = await prisma.investigation.findFirst({
        where: { id: input.data.investigationId, organizationId, machineId },
      });
      if (!investigation) throw new AppError("NOT_FOUND", "Investigation not found");
      const parsed = StoredResultSchema.safeParse(investigation.result);
      if (parsed.success) {
        content = answerText(parsed.data);
        metadata = {
          investigationId: investigation.id,
          abstained: parsed.data.abstained,
          citations: citationsOf(parsed.data),
        };
      } else {
        metadata = { investigationId: investigation.id };
      }
    }

    const [userMessage, assistantMessage] = await prisma.$transaction([
      prisma.machineChatMessage.create({
        data: { organizationId, machineId, userId: auth.user.id, thread: input.data.thread, role: "USER", content: input.data.message },
      }),
      prisma.machineChatMessage.create({
        data: { organizationId, machineId, userId: auth.user.id, thread: input.data.thread, role: "ASSISTANT", content, metadata },
      }),
    ]);

    sendSuccess(res, {
      messages: [userMessage, assistantMessage].map((message) => ({
        id: message.id,
        thread: message.thread,
        role: message.role,
        content: message.content,
        metadata: message.metadata,
        createdAt: message.createdAt.toISOString(),
      })),
      investigationId: input.data.investigationId ?? null,
    }, 201);
  }));

  return router;
}
