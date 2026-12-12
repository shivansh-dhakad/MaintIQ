import { LivenessResponseSchema, type LivenessData } from "@feron/contracts";
import { z } from "zod";
import { httpGet } from "../lib/http.js";
import { AppError } from "../lib/errors.js";

const InvestigationResultSchema = z.object({
  investigationId: z.string().uuid(),
  summary: z.string(),
  summaryEvidenceIds: z.array(z.string()),
  predictedFault: z.string().nullable(),
  predictedFaultEvidenceIds: z.array(z.string()),
  supportingEvidence: z.array(z.object({ finding: z.string(), evidenceIds: z.array(z.string()) })),
  contradictingEvidence: z.array(z.object({ finding: z.string(), evidenceIds: z.array(z.string()) })),
  rootCauseHypotheses: z.array(z.object({ finding: z.string(), evidenceIds: z.array(z.string()), uncertainty: z.string() })),
  missingInformation: z.array(z.string()),
  suggestedInspections: z.array(z.object({ finding: z.string(), evidenceIds: z.array(z.string()) })),
  sourceCitations: z.array(z.object({ evidenceId: z.string(), sourceType: z.string(), citation: z.record(z.unknown()) })),
  evidence: z.array(z.object({ evidenceId: z.string(), sourceType: z.string(), content: z.string(), citation: z.record(z.unknown()) })),
  limitations: z.array(z.string()),
  abstained: z.boolean(),
  requiresHumanApproval: z.literal(true),
  report: z.record(z.unknown()).nullable(),
});

export type InvestigationResult = z.infer<typeof InvestigationResultSchema>;

const PredictionResultSchema = z.object({
  diagnosticId: z.string().uuid(),
  predictedFault: z.enum(["healthy", "bearing_fault", "imbalance", "looseness", "misalignment"]),
  classProbabilities: z.record(z.number()),
  confidence: z.number().min(0).max(1),
  modelVersion: z.string(),
  featureInformation: z.record(z.unknown()),
  processingTimeMs: z.number(),
  validationStatus: z.literal("valid"),
});

const RagSearchResultSchema = z.object({
  results: z.array(z.unknown()),
  insufficientEvidence: z.boolean(),
  trustBoundary: z.string(),
});

const RagIngestResultSchema = z.object({
  documentId: z.string(),
  status: z.enum(["PENDING", "PROCESSING", "READY", "FAILED"]),
  checksum: z.string().nullable().optional(),
  revision: z.string().nullable().optional(),
  chunks: z.number().optional(),
  error: z.string().nullable().optional(),
});

const RagDeleteResultSchema = z.object({
  documentId: z.string(),
  deletedChunks: z.number().int().nonnegative(),
});

/** Bounded HTTP client for liveness and authenticated investigation calls to the Python service. */
export class IntelligenceClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    private readonly maxRetries: number,
    private readonly internalToken?: string,
    private readonly investigationTimeoutMs = 300_000,
  ) {}

  async liveness(): Promise<LivenessData> {
    const res = await httpGet(`${this.baseUrl}/health/live`, {
      timeoutMs: this.timeoutMs,
      retries: this.maxRetries,
    });
    if (!res.ok) throw new AppError("UPSTREAM_UNAVAILABLE", `Intelligence service responded ${res.status}`);
    const parsed = LivenessResponseSchema.safeParse(await res.json());
    if (!parsed.success) throw new AppError("UPSTREAM_UNAVAILABLE", "Intelligence service returned an invalid response");
    return parsed.data.data;
  }

  async investigate(payload: Record<string, unknown>): Promise<InvestigationResult> {
    if (!this.internalToken) {
      throw new AppError("UPSTREAM_UNAVAILABLE", "Investigation service authentication is not configured");
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.investigationTimeoutMs);
    try {
      const response = await fetch(`${this.baseUrl}/api/v1/investigations/run`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-feron-internal-token": this.internalToken,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new AppError(
          response.status === 504 ? "UPSTREAM_TIMEOUT" : "UPSTREAM_UNAVAILABLE",
          `Investigation service responded ${response.status}`,
        );
      }
      const body: unknown = await response.json();
      const envelope = z.object({ success: z.literal(true), data: InvestigationResultSchema }).safeParse(body);
      if (!envelope.success) {
        throw new AppError("UPSTREAM_UNAVAILABLE", "Investigation service returned an invalid response");
      }
      return envelope.data.data;
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error instanceof SyntaxError) {
        throw new AppError("UPSTREAM_UNAVAILABLE", "Investigation service returned an invalid response");
      }
      const timedOut = error instanceof Error && error.name === "AbortError";
      throw new AppError(
        timedOut ? "UPSTREAM_TIMEOUT" : "UPSTREAM_UNAVAILABLE",
        timedOut ? "Investigation service timed out" : "Investigation service is unreachable",
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async predict(payload: Record<string, unknown>): Promise<z.infer<typeof PredictionResultSchema>> {
    const body = await this.internalJsonPost("/api/v1/diagnostics/predict", payload, 30_000);
    const parsed = z.object({ success: z.literal(true), data: PredictionResultSchema }).safeParse(body);
    if (!parsed.success) {
      throw new AppError("UPSTREAM_UNAVAILABLE", "Intelligence service returned an invalid prediction");
    }
    return parsed.data.data;
  }

  async searchDocuments(payload: Record<string, unknown>): Promise<z.infer<typeof RagSearchResultSchema>> {
    const body = await this.internalJsonPost("/api/v1/rag/search", payload, 30_000);
    const parsed = z.object({ success: z.literal(true), data: RagSearchResultSchema }).safeParse(body);
    if (!parsed.success) {
      throw new AppError("UPSTREAM_UNAVAILABLE", "Intelligence service returned invalid search results");
    }
    return parsed.data.data;
  }

  async ingestDocument(input: {
    file: Uint8Array;
    fileName: string;
    contentType: string;
    organizationId: string;
    revision: string;
    title: string;
    metadata: Record<string, unknown>;
  }): Promise<z.infer<typeof RagIngestResultSchema>> {
    const form = new FormData();
    form.append("file", new Blob([Uint8Array.from(input.file)], { type: input.contentType }), input.fileName);
    form.append("organization_id", input.organizationId);
    form.append("revision", input.revision);
    form.append("title", input.title);
    form.append("metadata", JSON.stringify(input.metadata));
    const body = await this.internalPost("/api/v1/rag/ingest", form, {}, this.investigationTimeoutMs);
    const parsed = z.object({ success: z.literal(true), data: RagIngestResultSchema }).safeParse(body);
    if (!parsed.success) {
      throw new AppError("UPSTREAM_UNAVAILABLE", "Intelligence service returned invalid ingestion status");
    }
    return parsed.data.data;
  }

  async deleteDocument(documentId: string, organizationId: string): Promise<z.infer<typeof RagDeleteResultSchema>> {
    const query = new URLSearchParams({ organization_id: organizationId });
    const body = await this.internalRequest(
      "DELETE",
      `/api/v1/rag/documents/${encodeURIComponent(documentId)}?${query.toString()}`,
      undefined,
      {},
      this.timeoutMs,
    );
    const parsed = z.object({ success: z.literal(true), data: RagDeleteResultSchema }).safeParse(body);
    if (!parsed.success) {
      throw new AppError("UPSTREAM_UNAVAILABLE", "Intelligence service returned an invalid deletion result");
    }
    return parsed.data.data;
  }

  private async internalJsonPost(path: string, payload: Record<string, unknown>, timeoutMs = this.timeoutMs): Promise<unknown> {
    return this.internalPost(
      path,
      JSON.stringify(payload),
      { "content-type": "application/json" },
      timeoutMs,
    );
  }

  private async internalPost(
    path: string,
    body: string | FormData,
    headers: Record<string, string> = {},
    timeoutMs = this.timeoutMs,
  ): Promise<unknown> {
    return this.internalRequest("POST", path, body, headers, timeoutMs);
  }

  private async internalRequest(
    method: "POST" | "DELETE",
    path: string,
    body: string | FormData | undefined,
    headers: Record<string, string> = {},
    timeoutMs = this.timeoutMs,
  ): Promise<unknown> {
    if (!this.internalToken) {
      throw new AppError("UPSTREAM_UNAVAILABLE", "Intelligence service authentication is not configured");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { ...headers, "x-feron-internal-token": this.internalToken },
        body,
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new AppError(
          response.status === 504 ? "UPSTREAM_TIMEOUT" : "UPSTREAM_UNAVAILABLE",
          `Intelligence service responded ${response.status}`,
        );
      }
      return await response.json() as unknown;
    } catch (error) {
      if (error instanceof AppError) throw error;
      const timedOut = error instanceof Error && error.name === "AbortError";
      throw new AppError(
        timedOut ? "UPSTREAM_TIMEOUT" : "UPSTREAM_UNAVAILABLE",
        timedOut ? "Intelligence service timed out" : "Intelligence service is unreachable",
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
