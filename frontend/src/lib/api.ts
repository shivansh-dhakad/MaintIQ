import { ApiErrorSchema, CsrfResponseSchema, type ApiMeta } from "@feron/contracts";
import type { ZodTypeAny, z } from "zod";

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "/api/v1";
const BASE_URL = API_BASE_URL;
const DEFAULT_TIMEOUT_MS = 10_000;

let inMemoryCsrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
}

export function getCsrfToken(): string | null {
  return inMemoryCsrfToken;
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly kind: "network" | "timeout" | "api" | "invalid_response",
    readonly status?: number,
    readonly code?: string,
    readonly requestId?: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export interface ApiRequestOptions<S extends ZodTypeAny> {
  schema: S;
  acceptStatuses?: number[];
  timeoutMs?: number;
  signal?: AbortSignal;
  body?: unknown;
  contentType?: string;
  extraHeaders?: Record<string, string>;
  onUploadProgress?: (percent: number) => void;
}

async function rawRequest<S extends ZodTypeAny>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  opts: ApiRequestOptions<S>,
  csrfToken?: string | null,
): Promise<z.infer<S>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  opts.signal?.addEventListener("abort", () => controller.abort(), { once: true });

  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.body !== undefined) {
    headers["content-type"] = opts.contentType ?? "application/json";
  }
  Object.assign(headers, opts.extraHeaders);
  if (method !== "GET" && csrfToken) {
    headers["x-csrf-token"] = csrfToken;
  }

  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      credentials: "include",
      signal: controller.signal,
      headers,
      body: opts.body !== undefined
        ? opts.contentType
          ? opts.body as BodyInit
          : JSON.stringify(opts.body)
        : undefined,
    });
  } catch (err) {
    if (controller.signal.aborted && controller.signal.reason === "timeout") {
      throw new ApiClientError("The request timed out", "timeout");
    }
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiClientError("Unable to reach the FERON API", "network");
  } finally {
    clearTimeout(timer);
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiClientError("The server returned an unreadable response", "invalid_response", res.status);
  }

  if (res.ok || opts.acceptStatuses?.includes(res.status)) {
    const parsed = opts.schema.safeParse(body);
    if (!parsed.success) {
      throw new ApiClientError("The server response did not match the expected format", "invalid_response", res.status);
    }
    return parsed.data;
  }

  const err = ApiErrorSchema.safeParse(body);
  if (err.success) {
    throw new ApiClientError(
      err.data.error.message,
      "api",
      res.status,
      err.data.error.code,
      (err.data.meta as ApiMeta).requestId,
      err.data.error.details,
    );
  }
  throw new ApiClientError(`Request failed with status ${res.status}`, "api", res.status);
}

export async function ensureCsrfToken(signal?: AbortSignal): Promise<string> {
  if (inMemoryCsrfToken) return inMemoryCsrfToken;
  const res = await rawRequest("GET", "/auth/csrf", { schema: CsrfResponseSchema, signal });
  inMemoryCsrfToken = res.data.csrfToken;
  return inMemoryCsrfToken;
}

export async function apiGet<S extends ZodTypeAny>(path: string, opts: ApiRequestOptions<S>): Promise<z.infer<S>> {
  return rawRequest("GET", path, opts);
}

export async function apiMutate<S extends ZodTypeAny>(
  method: "POST" | "PATCH" | "DELETE",
  path: string,
  opts: ApiRequestOptions<S>,
): Promise<z.infer<S>> {
  const csrf = await ensureCsrfToken(opts.signal);
  try {
    return await rawRequest(method, path, opts, csrf);
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 403 && err.message.toLowerCase().includes("csrf")) {
      inMemoryCsrfToken = null;
      const refreshed = await ensureCsrfToken(opts.signal);
      return rawRequest(method, path, opts, refreshed);
    }
    throw err;
  }
}

export async function apiUpload<S extends ZodTypeAny>(
  path: string,
  file: File,
  opts: ApiRequestOptions<S> & { extraHeaders: Record<string, string> },
): Promise<z.infer<S>> {
  const csrf = await ensureCsrfToken(opts.signal);
  const request = (token: string) => new Promise<z.infer<S>>((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new DOMException("The request was aborted", "AbortError"));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE_URL}${path}`);
    xhr.withCredentials = true;
    xhr.timeout = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    xhr.setRequestHeader("accept", "application/json");
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.setRequestHeader("x-csrf-token", token);
    for (const [name, value] of Object.entries(opts.extraHeaders)) xhr.setRequestHeader(name, value);

    const abort = () => xhr.abort();
    opts.signal?.addEventListener("abort", abort, { once: true });
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) opts.onUploadProgress?.(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      opts.signal?.removeEventListener("abort", abort);
      let responseBody: unknown;
      try {
        responseBody = JSON.parse(xhr.responseText) as unknown;
      } catch {
        reject(new ApiClientError("The server returned an unreadable response", "invalid_response", xhr.status));
        return;
      }
      if ((xhr.status >= 200 && xhr.status < 300) || opts.acceptStatuses?.includes(xhr.status)) {
        const parsed = opts.schema.safeParse(responseBody);
        if (!parsed.success) {
          reject(new ApiClientError("The server response did not match the expected format", "invalid_response", xhr.status));
          return;
        }
        resolve(parsed.data);
        return;
      }
      const apiError = ApiErrorSchema.safeParse(responseBody);
      if (apiError.success) {
        reject(new ApiClientError(
          apiError.data.error.message,
          "api",
          xhr.status,
          apiError.data.error.code,
          apiError.data.meta.requestId,
          apiError.data.error.details,
        ));
        return;
      }
      reject(new ApiClientError(`Request failed with status ${xhr.status}`, "api", xhr.status));
    };
    xhr.onerror = () => {
      opts.signal?.removeEventListener("abort", abort);
      reject(new ApiClientError("Unable to reach the FERON API", "network"));
    };
    xhr.ontimeout = () => {
      opts.signal?.removeEventListener("abort", abort);
      reject(new ApiClientError("The request timed out", "timeout"));
    };
    xhr.onabort = () => {
      opts.signal?.removeEventListener("abort", abort);
      reject(opts.signal?.aborted ? new DOMException("The request was aborted", "AbortError") : new ApiClientError("The request was aborted", "network"));
    };
    xhr.send(file);
  });
  try {
    return await request(csrf);
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 403 && err.message.toLowerCase().includes("csrf")) {
      inMemoryCsrfToken = null;
      return request(await ensureCsrfToken(opts.signal));
    }
    throw err;
  }
}
