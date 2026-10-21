import { authenticate } from "./auth";
import { runCleanup } from "./cleanup";
import {
  ApiError,
  VERSION,
  errorResponse,
  getAllowedOrigin,
  json,
  withCors
} from "./http";
import { getMe, logout, deleteAccount } from "./routes/account";
import { startEmailAuth, verifyEmailCode, verifyGoogle } from "./routes/auth";
import { getOutbox } from "./routes/dev";
import { pullSync, pushSync } from "./routes/sync";
import type { Env } from "./types";

function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  if (method === "GET" && path === "/v1/health") {
    return Promise.resolve(json({ ok: true, version: VERSION }));
  }
  if (method === "POST" && path === "/v1/auth/email/start") {
    return startEmailAuth(request, env);
  }
  if (method === "POST" && path === "/v1/auth/email/verify") {
    return verifyEmailCode(request, env);
  }
  if (method === "POST" && path === "/v1/auth/google/verify") {
    return verifyGoogle(request, env);
  }
  if (method === "GET" && path === "/v1/me") {
    return getMe(request, env);
  }
  if (method === "POST" && path === "/v1/auth/logout") {
    return logout(request, env);
  }
  if (method === "POST" && path === "/v1/sync/push") {
    return pushSync(request, env);
  }
  if (method === "GET" && path === "/v1/sync/pull") {
    return pullSync(request, env);
  }
  if (method === "DELETE" && path === "/v1/account") {
    return deleteAccount(request, env);
  }
  if (method === "GET" && path === "/dev/outbox") {
    return getOutbox(request, env);
  }
  return Promise.reject(new ApiError(404, "not_found", "Route not found"));
}

async function handle(request: Request, env: Env): Promise<Response> {
  const origin = getAllowedOrigin(request, env);
  if (request.method === "OPTIONS") {
    if (!origin) {
      return withCors(
        errorResponse(new ApiError(403, "origin_not_allowed", "Origin is not allowed")),
        request,
        env
      );
    }
    return withCors(new Response(null, { status: 204 }), request, env);
  }
  if (request.headers.has("Origin") && !origin) {
    return withCors(
      errorResponse(new ApiError(403, "origin_not_allowed", "Origin is not allowed")),
      request,
      env
    );
  }
  try {
    return withCors(await route(request, env), request, env);
  } catch (error) {
    return withCors(errorResponse(error), request, env);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handle(request, env);
  },
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await runCleanup(env);
  }
} satisfies ExportedHandler<Env>;

// Re-exported for integration tests that exercise authenticated handlers.
export { authenticate };
