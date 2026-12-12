import { z } from "zod";

const csv = (value: string) =>
  value.split(",").map((s) => s.trim()).filter(Boolean);

export const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  API_HOST: z.string().default("127.0.0.1"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGINS: z.string().default("http://localhost:5173").transform(csv),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30_000),
  HEALTH_PROBE_TIMEOUT_MS: z.coerce.number().int().min(200).default(2_000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url().optional().or(z.literal("")).transform((v) => v || undefined),
  QDRANT_URL: z.string().url(),
  QDRANT_API_KEY: z.string().optional().transform((v) => (v ? v : undefined)),
  INTELLIGENCE_URL: z.string().url(),
  INTELLIGENCE_TIMEOUT_MS: z.coerce.number().int().min(200).default(3_000),
  INTELLIGENCE_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(1),
  INTELLIGENCE_INTERNAL_TOKEN: z.string().min(32).optional(),
  INTELLIGENCE_INVESTIGATION_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(300_000),
  APP_PUBLIC_URL: z.string().url().default("http://localhost:5173"),
  SESSION_TTL_SECONDS: z.coerce.number().int().min(60).default(28_800),
  SESSION_MAX_LIFETIME_SECONDS: z.coerce.number().int().min(300).default(604_800),
  SESSION_RENEW_THRESHOLD_SECONDS: z.coerce.number().int().min(30).default(3_600),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  COOKIE_DOMAIN: z.string().optional().transform((v) => (v ? v : undefined)),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(900_000),
  AUTH_RATE_LIMIT_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(10),
  AUTH_TOKEN_PEPPER: z.string().optional().transform((v) => (v ? v : undefined)),
  DEMO_SEED_PASSWORD: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(12).optional(),
  ),
}).superRefine((env, ctx) => {
  if (env.NODE_ENV === "production" && !env.REDIS_URL) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["REDIS_URL"],
      message: "is required in production",
    });
  }
  if (env.NODE_ENV === "production" && !env.INTELLIGENCE_INTERNAL_TOKEN) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["INTELLIGENCE_INTERNAL_TOKEN"],
      message: "is required in production",
    });
  }
});

export type Env = z.infer<typeof EnvSchema>;

/** Parses and validates configuration. Throws a readable error listing every problem. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
  }
  return result.data;
}
