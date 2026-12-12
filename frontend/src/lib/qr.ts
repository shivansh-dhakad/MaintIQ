import { z } from "zod";
import { ApiClientError, API_BASE_URL, apiMutate } from "./api";
import { CaseSchema, getData } from "./workspace";

/** Machine QR identity and problem-report calls used by the scan flow and the profile page. */

export const QR_TOKEN_PATTERN = /^[a-f0-9]{64}$/;

export const MachineQrIdentitySchema = z.object({
  machineId: z.string(),
  machineName: z.string(),
  machineIdentifier: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  qrToken: z.string(),
  qrUrl: z.string().nullable().optional(),
  qrVersion: z.number(),
  issuedAt: z.string().nullable().optional(),
}).passthrough();

export const MachineQrResolutionSchema = z.object({
  machineId: z.string(),
  name: z.string(),
  machineIdentifier: z.string().nullable().optional(),
  category: z.string(),
  location: z.string().nullable().optional(),
  criticality: z.number(),
  archived: z.boolean(),
  qrVersion: z.number(),
}).passthrough();

export const MachineProblemReportSchema = CaseSchema;

export type MachineQrIdentity = z.infer<typeof MachineQrIdentitySchema>;
export type MachineQrResolution = z.infer<typeof MachineQrResolutionSchema>;
export type MachineProblemReport = z.infer<typeof MachineProblemReportSchema>;

/**
 * Mirrors the API parser: accepts the FERON scan link, `feron:machine:<token>` or a bare
 * token. Returns the token, or null when the label is not a FERON machine label.
 */
export function parseQrPayload(raw: string): string | null {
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

export function getMachineQrIdentity(machineId: string, signal?: AbortSignal) {
  return getData(`/machines/${machineId}/qr`, MachineQrIdentitySchema, signal);
}

export function rotateMachineQrIdentity(machineId: string) {
  return apiMutate("POST", `/machines/${machineId}/qr/rotate`, {
    schema: z.object({ success: z.literal(true), data: MachineQrIdentitySchema }).passthrough(),
  }).then((response) => response.data);
}

export function resolveMachineQr(token: string, signal?: AbortSignal) {
  return getData(`/machines/qr/resolve?token=${encodeURIComponent(token)}`, MachineQrResolutionSchema, signal);
}

export function reportMachineProblem(
  machineId: string,
  input: { title: string; description: string; severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"; symptoms?: string | null; observedAt?: string | null },
) {
  return apiMutate("POST", `/machines/${machineId}/report-problem`, {
    schema: z.object({ success: z.literal(true), data: MachineProblemReportSchema }).passthrough(),
    body: input,
  }).then((response) => response.data);
}

async function binaryRequest(path: string, signal?: AbortSignal): Promise<Blob> {
  const res = await fetch(`${API_BASE_URL}${path}`, { credentials: "include", signal, headers: { accept: "image/png,application/pdf" } });
  if (!res.ok) {
    let message = `Request failed with status ${res.status}`;
    let code: string | undefined;
    try {
      const body = (await res.json()) as { error?: { message?: string; code?: string } };
      if (body.error?.message) message = body.error.message;
      code = body.error?.code;
    } catch {
      // The server did not return a JSON error body.
    }
    throw new ApiClientError(message, "api", res.status, code);
  }
  return res.blob();
}

/** The stored QR image. `download` asks the API for an attachment instead of an inline image. */
export function fetchMachineQrPng(machineId: string, download = false, signal?: AbortSignal) {
  return binaryRequest(`/machines/${machineId}/qr.png${download ? "?download=1" : ""}`, signal);
}

export function fetchMachineQrLabelPdf(machineId: string, signal?: AbortSignal) {
  return binaryRequest(`/machines/${machineId}/qr/label.pdf`, signal);
}

/** Saves a blob under a suggested file name. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function labelFileName(machineName: string, machineIdentifier: string | null | undefined, extension: string): string {
  const stem = (machineIdentifier || machineName).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "machine";
  return `FERON-${stem}-${extension}`;
}

export async function downloadMachineQr(machine: { name: string; externalId?: string | null; id: string }): Promise<void> {
  saveBlob(await fetchMachineQrPng(machine.id, true), labelFileName(machine.name, machine.externalId, "qr.png"));
}

export async function downloadMachineQrLabel(machine: { name: string; externalId?: string | null; id: string }): Promise<void> {
  saveBlob(await fetchMachineQrLabelPdf(machine.id), labelFileName(machine.name, machine.externalId, "label.pdf"));
}

/**
 * Prints the label in a hidden frame so the current page keeps its state and the camera
 * is not stopped. The printed sheet uses the same identity as the PDF download.
 */
export async function printMachineQrLabel(machine: { name: string; externalId?: string | null; location?: string | null; id: string }): Promise<void> {
  const blob = await fetchMachineQrLabelPdf(machine.id);
  const url = URL.createObjectURL(blob);
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.position = "fixed";
  frame.style.right = "0";
  frame.style.bottom = "0";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  frame.src = url;
  const cleanup = () => {
    window.setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 1_000);
  };
  frame.addEventListener("load", () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } finally {
      cleanup();
    }
  });
  document.body.append(frame);
}
