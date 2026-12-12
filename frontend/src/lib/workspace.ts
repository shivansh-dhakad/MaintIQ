import { z, type ZodTypeAny } from "zod";
import { apiGet, apiMutate, apiUpload, type ApiRequestOptions } from "./api";

export const MachineSchema = z.object({
  id: z.string(),
  name: z.string(),
  externalId: z.string().nullable().optional(),
  category: z.string(),
  manufacturer: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  serialNumber: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  criticality: z.number().optional(),
  archivedAt: z.string().nullable().optional(),
  metadata: z.unknown().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
}).passthrough();

export const DiagnosticSchema = z.object({
  id: z.string(),
  machineId: z.string(),
  sensorUploadId: z.string().nullable().optional(),
  status: z.string(),
  faultClass: z.string().nullable().optional(),
  confidence: z.number().nullable().optional(),
  result: z.unknown().nullable().optional(),
  createdAt: z.string().optional(),
  completedAt: z.string().nullable().optional(),
}).passthrough();

export const InvestigationSchema = z.object({
  id: z.string(),
  machineId: z.string(),
  diagnosticId: z.string().nullable().optional(),
  title: z.string(),
  status: z.string(),
  summary: z.string().nullable().optional(),
  result: z.unknown().nullable().optional(),
  engineerFeedback: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
}).passthrough();

export const CaseSchema = z.object({
  id: z.string(),
  machineId: z.string(),
  diagnosticId: z.string().nullable().optional(),
  title: z.string(),
  description: z.string().nullable().optional(),
  resolution: z.string().nullable().optional(),
  severity: z.string().nullable().optional(),
  symptoms: z.string().nullable().optional(),
  reportedById: z.string().nullable().optional(),
  status: z.string(),
  occurredAt: z.string().nullable().optional(),
  resolvedAt: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
}).passthrough();

export const DocumentSchema = z.object({
  id: z.string(),
  title: z.string(),
  documentType: z.string(),
  version: z.number(),
  storageKey: z.string().nullable().optional(),
  sourceUri: z.string().nullable().optional(),
  checksum: z.string().nullable().optional(),
  ingestionStatus: z.string(),
  metadata: z.unknown().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
}).passthrough();

export const ReportSchema = z.object({
  id: z.string(),
  name: z.string(),
  reportType: z.string(),
  status: z.string(),
  payload: z.unknown().nullable().optional(),
  generatedAt: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
}).passthrough();

export type Machine = z.infer<typeof MachineSchema>;
export type Diagnostic = z.infer<typeof DiagnosticSchema>;
export type Investigation = z.infer<typeof InvestigationSchema>;
export type MaintenanceCase = z.infer<typeof CaseSchema>;
export type KnowledgeDocument = z.infer<typeof DocumentSchema>;
export type Report = z.infer<typeof ReportSchema>;

const Envelope = <S extends ZodTypeAny>(data: S) =>
  z.object({ success: z.literal(true), data, meta: z.object({ requestId: z.string() }).passthrough().optional() });

export async function getData<S extends ZodTypeAny>(
  path: string,
  schema: S,
  signal?: AbortSignal,
): Promise<z.infer<S>> {
  const response = await apiGet(path, { schema: Envelope(schema), signal });
  return response.data;
}

export async function postData<S extends ZodTypeAny>(
  path: string,
  schema: S,
  body: unknown,
): Promise<z.infer<S>> {
  const response = await apiMutate("POST", path, { schema: Envelope(schema), body });
  return response.data;
}

export async function patchData<S extends ZodTypeAny>(
  path: string,
  schema: S,
  body: unknown,
): Promise<z.infer<S>> {
  const response = await apiMutate("PATCH", path, { schema: Envelope(schema), body });
  return response.data;
}

export async function uploadData<S extends ZodTypeAny>(
  path: string,
  file: File,
  opts: ApiRequestOptions<S> & { extraHeaders: Record<string, string> },
): Promise<z.infer<S>> {
  const response = await apiUpload(path, file, { ...opts, schema: Envelope(opts.schema) });
  return response.data;
}

export function listSchema<S extends ZodTypeAny>(item: S) {
  return z.object({
    items: z.array(item),
    page: z.number().optional(),
    pageSize: z.number().optional(),
    total: z.number().optional(),
  });
}

export const stringArray = z.array(z.string());
