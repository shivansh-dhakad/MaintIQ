import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express, type RequestHandler } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { Logger } from "pino";
import type { Env } from "./config/env.js";
import { authenticate } from "./middleware/authenticate.js";
import { requireCsrf } from "./middleware/csrf.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFound } from "./middleware/not-found.js";
import { requestId } from "./middleware/request-id.js";
import { requestTimeout } from "./middleware/timeout.js";
import { AuthController } from "./modules/auth/auth.controller.js";
import type { AuthRepository } from "./modules/auth/auth.repository.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { resolveCookieConfig } from "./modules/auth/cookies.js";
import type { Mailer } from "./modules/auth/mailer.js";
import type { RateLimiter } from "./modules/auth/rate-limiter.js";
import type { SessionCache } from "./modules/auth/session-cache.js";
import { HealthController } from "./modules/health/health.controller.js";
import { healthRoutes } from "./modules/health/health.routes.js";
import { HealthService } from "./modules/health/health.service.js";
import type { DependencyProbe } from "./modules/health/probes.js";
import { OrgController } from "./modules/org/org.controller.js";
import { orgRoutes } from "./modules/org/org.routes.js";
import { OrgService } from "./modules/org/org.service.js";
import type { PrismaClient } from "@prisma/client";
import { coreRoutes } from "./modules/core/core.routes.js";
import type { IntelligenceClient } from "./infra/intelligence-client.js";
import type { Redis } from "ioredis";
import { RedisCacheService } from "./infra/cache.js";

export const API_VERSION = "0.1.0";

export interface AuthAppDeps {
  repo: AuthRepository;
  rateLimiter: RateLimiter;
  sessionCache: SessionCache;
  mailer: Mailer;
  now?: () => Date;
  mountProtectedRoutes?: (app: Express, helpers: { requireAuth: RequestHandler; csrfGuard: RequestHandler }) => void;
}

export interface CoreAppDeps {
  prisma: PrismaClient;
  redis?: Redis;
  intelligence?: Pick<IntelligenceClient, "investigate"> &
    Partial<Pick<IntelligenceClient, "predict" | "searchDocuments" | "ingestDocument" | "deleteDocument">>;
}

export interface AppDeps {
  env: Pick<
    Env,
    | "NODE_ENV"
    | "CORS_ORIGINS"
    | "REQUEST_TIMEOUT_MS"
    | "HEALTH_PROBE_TIMEOUT_MS"
    | "APP_PUBLIC_URL"
    | "SESSION_TTL_SECONDS"
    | "SESSION_MAX_LIFETIME_SECONDS"
    | "SESSION_RENEW_THRESHOLD_SECONDS"
    | "COOKIE_SECURE"
    | "COOKIE_DOMAIN"
    | "AUTH_RATE_LIMIT_WINDOW_MS"
    | "AUTH_RATE_LIMIT_MAX_ATTEMPTS"
    | "AUTH_TOKEN_PEPPER"
    | "INTELLIGENCE_INTERNAL_TOKEN"
    | "INTELLIGENCE_INVESTIGATION_TIMEOUT_MS"
  >;
  logger: Logger;
  probes: DependencyProbe[];
  auth?: AuthAppDeps;
  core?: CoreAppDeps;
}

/** Builds the Express app. All collaborators are injected so tests need no live services. */
export function createApp({ env, logger, probes, auth, core }: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (_req, res) => String(res.locals["requestId"]),
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info"),
      autoLogging: { ignore: (req) => req.url?.startsWith("/api/v1/health/live") ?? false },
    }),
  );
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGINS, credentials: true }));
  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));
  app.use(requestTimeout(env.REQUEST_TIMEOUT_MS, env.INTELLIGENCE_INVESTIGATION_TIMEOUT_MS + 1_000));

  const health = new HealthController(
    new HealthService({
      serviceName: "feron-api",
      version: API_VERSION,
      probes,
      probeTimeoutMs: env.HEALTH_PROBE_TIMEOUT_MS,
    }),
  );
  app.use("/api/v1/health", healthRoutes(health));

  if (auth) {
    const cookieConfig = resolveCookieConfig(env);
    const authService = new AuthService(
      auth.repo,
      auth.rateLimiter,
      auth.sessionCache,
      auth.mailer,
      {
        appPublicUrl: env.APP_PUBLIC_URL,
        allowDemoLogin: env.NODE_ENV === "development",
        sessionTtlSeconds: env.SESSION_TTL_SECONDS,
        sessionMaxLifetimeSeconds: env.SESSION_MAX_LIFETIME_SECONDS,
        sessionRenewThresholdSeconds: env.SESSION_RENEW_THRESHOLD_SECONDS,
        rateLimitWindowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
        rateLimitMaxAttempts: env.AUTH_RATE_LIMIT_MAX_ATTEMPTS,
        tokenPepper: env.AUTH_TOKEN_PEPPER,
      },
      auth.now,
    );
    const requireAuth = authenticate(authService, cookieConfig);
    const csrfGuard = requireCsrf(authService);
    const authController = new AuthController(authService, cookieConfig, env.SESSION_TTL_SECONDS);
    app.use("/api/v1/auth", authRoutes(authController, requireAuth, csrfGuard, env.NODE_ENV === "development"));

    const orgService = new OrgService(auth.repo, auth.sessionCache);
    const orgController = new OrgController(orgService);
    app.use("/api/v1/org", orgRoutes(orgController, auth.repo, requireAuth, csrfGuard));

    if (core) {
      const cache = core.redis ? new RedisCacheService(core.redis, logger) : undefined;
      app.use(
        "/api/v1",
        coreRoutes(core.prisma, auth.repo, requireAuth, csrfGuard, core.intelligence, core.redis, cache, env.APP_PUBLIC_URL),
      );
    }

    auth.mountProtectedRoutes?.(app, { requireAuth, csrfGuard });
  }

  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
