import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { Router, type Request, type RequestHandler, type Response } from "express";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import QRCode from "qrcode";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { sendSuccess } from "../../lib/respond.js";
import { extractRequestContext, getAuthContext } from "../../middleware/authenticate.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import { requirePermission } from "../../middleware/require-permission.js";
import type { AuthRepository } from "../auth/auth.repository.js";

/**
 * Machine QR identity.
 *
 * A machine QR code carries one opaque token, never a database id and never machine data.
 * The token resolves to the machine profile at scan time, so the label always shows the
 * current record. The token is not a credential: every resolve call still needs a session
 * and the `machines:read` permission for the token's organization.
 */

export const QR_TOKEN_PATTERN = /^[a-f0-9]{64}$/;

export function generateQrToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

/** Public deep link stored in the QR code. It opens the in-app scanner, then the profile. */
export function machineQrUrl(appPublicUrl: string, token: string): string {
  return `${appPublicUrl.replace(/\/+$/, "")}/scan?t=${token}`;
}

/**
 * Reads a scanned payload. Accepted forms: the FERON scan URL, `feron:machine:<token>`,
 * or a bare token. Anything else is rejected as an unreadable label.
 */
export function extractQrToken(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > 2048) return null;

  const lower = value.toLowerCase();
  if (QR_TOKEN_PATTERN.test(lower)) return lower;

  const prefixed = /^feron:machine:([a-f0-9]{64})$/i.exec(value);
  if (prefixed?.[1]) return prefixed[1].toLowerCase();

  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const token = url.searchParams.get("t") ?? url.searchParams.get("token");
    return token && QR_TOKEN_PATTERN.test(token.toLowerCase()) ? token.toLowerCase() : null;
  } catch {
    return null;
  }
}

export async function renderMachineQrPng(payload: string, size = 768): Promise<Buffer> {
  return QRCode.toBuffer(payload, { type: "png", errorCorrectionLevel: "M", margin: 2, width: size });
}

export interface QrLabelInput {
  machineName: string;
  machineId: string;
  location?: string | null;
  qrPng: Buffer;
  issuedAt?: Date;
}

const LABEL_W = 420;
const LABEL_H = 260;

function wrap(text: string, font: { widthOfTextAtSize: (text: string, size: number) => number }, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Printable industrial label: FERON branding, machine identity and the QR code. */
export async function renderMachineQrLabelPdf(input: QrLabelInput): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`FERON machine label ${input.machineId}`);
  pdf.setProducer("FERON");
  pdf.setCreator("FERON");
  const page = pdf.addPage([LABEL_W, LABEL_H]);
  const { width, height } = page.getSize();

  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.CourierBold);

  const ink = rgb(0.086, 0.125, 0.169);
  const mute = rgb(0.294, 0.345, 0.4);
  const rust = rgb(0.784, 0.294, 0.125);
  const line = rgb(0.788, 0.82, 0.855);

  page.drawRectangle({ x: 0, y: 0, width, height, color: rgb(1, 1, 1) });
  page.drawRectangle({ x: 12, y: 12, width: width - 24, height: height - 24, borderColor: line, borderWidth: 1 });
  page.drawRectangle({ x: 12, y: height - 52, width: width - 24, height: 40, color: ink });

  page.drawText("FERON", { x: 24, y: height - 40, size: 18, font: bold, color: rgb(1, 1, 1) });
  page.drawText("MACHINE IDENTIFICATION", { x: 96, y: height - 36, size: 8, font: regular, color: rgb(0.788, 0.82, 0.855) });
  page.drawRectangle({ x: 24, y: height - 46, width: 56, height: 2, color: rust });

  const qrSize = 148;
  const qrX = width - qrSize - 28;
  const qrY = 62;
  const embedded = await pdf.embedPng(input.qrPng);
  page.drawRectangle({ x: qrX - 8, y: qrY - 8, width: qrSize + 16, height: qrSize + 16, borderColor: line, borderWidth: 1 });
  page.drawImage(embedded, { x: qrX, y: qrY, width: qrSize, height: qrSize });

  const columnWidth = qrX - 40;
  const nameLines = wrap(input.machineName, bold, 15, columnWidth).slice(0, 3);
  let cursor = height - 78;
  for (const text of nameLines) {
    page.drawText(text, { x: 24, y: cursor, size: 15, font: bold, color: ink });
    cursor -= 18;
  }

  page.drawText("MACHINE ID", { x: 24, y: cursor - 4, size: 7, font: regular, color: mute });
  page.drawText(input.machineId, { x: 24, y: cursor - 18, size: 13, font: mono, color: ink });
  cursor -= 36;

  if (input.location) {
    const locationLines = wrap(input.location, regular, 9, columnWidth).slice(0, 2);
    for (const text of locationLines) {
      page.drawText(text, { x: 24, y: cursor, size: 9, font: regular, color: mute });
      cursor -= 12;
    }
  }

  page.drawText("Scan to View Machine Details", {
    x: 24,
    y: 34,
    size: 10,
    font: bold,
    color: ink,
  });
  const issued = (input.issuedAt ?? new Date()).toISOString().slice(0, 10);
  page.drawText(`Issued ${issued} · FERON digital asset label`, { x: 24, y: 21, size: 7, font: regular, color: mute });

  return Buffer.from(await pdf.save());
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error) && typeof error === "object" && (error as { code?: string }).code === "P2002";
}

/** Runs a token write and retries when the database reports a duplicate token. */
async function writeWithFreshToken<T>(write: (token: string) => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await write(generateQrToken());
    } catch (error) {
      lastError = error;
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw lastError;
}

async function scopedMachine(prisma: PrismaClient, organizationId: string, machineId: string) {
  const machine = await prisma.machine.findFirst({ where: { id: machineId, organizationId } });
  if (!machine) throw new AppError("NOT_FOUND", "Machine not found");
  return machine;
}

/**
 * Returns the machine with a QR identity, creating one when the record has none.
 * `updateMany` with `qrToken: null` makes concurrent requests converge on one token.
 */
async function ensureQrIdentity(prisma: PrismaClient, organizationId: string, machineId: string) {
  const machine = await scopedMachine(prisma, organizationId, machineId);
  if (machine.qrToken) return machine;
  await writeWithFreshToken((token) => prisma.machine.updateMany({
    where: { id: machineId, organizationId, qrToken: null },
    data: { qrToken: token, qrIssuedAt: new Date() },
  }));
  return scopedMachine(prisma, organizationId, machineId);
}

function safeFileStem(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return cleaned || "machine";
}

function identityResponse(machine: { id: string; name: string; externalId: string | null; location: string | null; qrToken: string | null; qrVersion: number; qrIssuedAt: Date | null }, appPublicUrl: string) {
  const token = machine.qrToken ?? "";
  return {
    machineId: machine.id,
    machineName: machine.name,
    machineIdentifier: machine.externalId,
    location: machine.location,
    qrToken: token,
    qrUrl: token ? machineQrUrl(appPublicUrl, token) : null,
    qrVersion: machine.qrVersion,
    issuedAt: machine.qrIssuedAt ? machine.qrIssuedAt.toISOString() : null,
  };
}

function wantsDownload(req: Request): boolean {
  return req.query["download"] === "1" || req.query["download"] === "true";
}

function sendBinary(res: Response, body: Buffer, contentType: string, filename: string, download: boolean): void {
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Length", String(body.length));
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${filename}"`);
  res.status(200).send(body);
}

const Id = z.string().uuid();

function machineIdOf(req: Request): string {
  const parsed = Id.safeParse(req.params["id"]);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "Invalid machine identifier");
  return parsed.data;
}

export interface MachineQrDeps {
  prisma: PrismaClient;
  repo: AuthRepository;
  csrf: RequestHandler;
  appPublicUrl: string;
}

/** Machine QR identity routes. Mounted under the authenticated core router. */
export function machineQrRoutes({ prisma, repo, csrf, appPublicUrl }: MachineQrDeps): Router {
  const router = Router();
  const qrPermission = requirePermission("machines:qr", repo);

  router.get("/qr/resolve", requirePermission("machines:read", repo), asyncHandler(async (req, res) => {
    const auth = getAuthContext(res).auth;
    const raw = typeof req.query["token"] === "string" ? req.query["token"] : "";
    const token = extractQrToken(raw);
    if (!token) throw new AppError("VALIDATION_ERROR", "This QR code is not a FERON machine label");

    const machine = await prisma.machine.findFirst({
      where: { qrToken: token, organizationId: auth.activeOrganization.organizationId },
      select: {
        id: true,
        name: true,
        externalId: true,
        category: true,
        location: true,
        criticality: true,
        archivedAt: true,
        qrVersion: true,
      },
    });
    if (!machine) throw new AppError("NOT_FOUND", "No machine is registered for this QR code");
    sendSuccess(res, {
      machineId: machine.id,
      name: machine.name,
      machineIdentifier: machine.externalId,
      category: machine.category,
      location: machine.location,
      criticality: machine.criticality,
      archived: machine.archivedAt !== null,
      qrVersion: machine.qrVersion,
    });
  }));

  router.post("/qr/backfill", csrf, qrPermission, asyncHandler(async (_req, res) => {
    const auth = getAuthContext(res).auth;
    const organizationId = auth.activeOrganization.organizationId;
    const missing = await prisma.machine.findMany({
      where: { organizationId, qrToken: null },
      select: { id: true },
      take: 500,
    });
    let issued = 0;
    for (const machine of missing) {
      const result = await writeWithFreshToken((token) => prisma.machine.updateMany({
        where: { id: machine.id, organizationId, qrToken: null },
        data: { qrToken: token, qrIssuedAt: new Date() },
      })).catch(() => ({ count: 0 }));
      issued += result.count;
    }
    sendSuccess(res, { issued, remaining: Math.max(0, missing.length - issued) });
  }));

  router.get("/:id/qr", qrPermission, asyncHandler(async (req, res) => {
    const auth = getAuthContext(res).auth;
    const machine = await ensureQrIdentity(prisma, auth.activeOrganization.organizationId, machineIdOf(req));
    sendSuccess(res, identityResponse(machine, appPublicUrl));
  }));

  router.get("/:id/qr.png", qrPermission, asyncHandler(async (req, res) => {
    const auth = getAuthContext(res).auth;
    const machine = await ensureQrIdentity(prisma, auth.activeOrganization.organizationId, machineIdOf(req));
    if (!machine.qrToken) throw new AppError("INTERNAL_ERROR", "Machine QR identity could not be issued");
    const png = await renderMachineQrPng(machineQrUrl(appPublicUrl, machine.qrToken));
    sendBinary(res, png, "image/png", `FERON-${safeFileStem(machine.externalId ?? machine.name)}-qr.png`, wantsDownload(req));
  }));

  router.get("/:id/qr/label.pdf", qrPermission, asyncHandler(async (req, res) => {
    const auth = getAuthContext(res).auth;
    const machine = await ensureQrIdentity(prisma, auth.activeOrganization.organizationId, machineIdOf(req));
    if (!machine.qrToken) throw new AppError("INTERNAL_ERROR", "Machine QR identity could not be issued");
    const qrPng = await renderMachineQrPng(machineQrUrl(appPublicUrl, machine.qrToken), 900);
    const pdf = await renderMachineQrLabelPdf({
      machineName: machine.name,
      machineId: machine.externalId ?? machine.id,
      location: machine.location,
      qrPng,
      issuedAt: machine.qrIssuedAt ?? undefined,
    });
    sendBinary(res, pdf, "application/pdf", `FERON-${safeFileStem(machine.externalId ?? machine.name)}-label.pdf`, true);
  }));

  router.post("/:id/qr/rotate", csrf, qrPermission, asyncHandler(async (req, res) => {
    const auth = getAuthContext(res).auth;
    const organizationId = auth.activeOrganization.organizationId;
    const machineId = machineIdOf(req);
    await ensureQrIdentity(prisma, organizationId, machineId);

    const updated = await writeWithFreshToken((token) => prisma.machine.update({
      where: { id: machineId },
      data: { qrToken: token, qrIssuedAt: new Date(), qrVersion: { increment: 1 } },
    }));

    const context = extractRequestContext(req, res);
    await repo.createAuditLog({
      organizationId,
      userId: auth.user.id,
      sessionId: auth.session.id,
      action: "machine.qr_rotated",
      resourceType: "machine",
      resourceId: machineId,
      outcome: "success",
      ipAddress: context.ipAddress,
      userAgent: context.userAgent,
      requestId: context.requestId,
      metadata: { qrVersion: updated.qrVersion },
    });

    sendSuccess(res, identityResponse(updated, appPublicUrl));
  }));

  return router;
}
