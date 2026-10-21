import type { Env } from "./types";

export const VERSION = "0.1.0";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message);
  }
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

export function empty(status = 204): Response {
  return new Response(null, { status });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    return json({ error: { code: error.code, message: error.message } }, error.status);
  }
  console.error("unhandled error", error);
  return json(
    { error: { code: "internal_error", message: "Internal server error" } },
    500
  );
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw new ApiError(400, "invalid_json", "Request body must be valid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(400, "invalid_request", "Request body must be a JSON object");
  }
  return value as Record<string, unknown>;
}

export function requireString(
  value: unknown,
  field: string,
  options: { min?: number; max?: number; trim?: boolean } = {}
): string {
  if (typeof value !== "string") {
    throw new ApiError(400, "invalid_request", `${field} must be a string`);
  }
  const result = options.trim === false ? value : value.trim();
  if (result.length < (options.min ?? 1) || result.length > (options.max ?? 4096)) {
    throw new ApiError(400, "invalid_request", `${field} has an invalid length`);
  }
  return result;
}

export function normalizeEmail(value: unknown): string {
  const email = requireString(value, "email", { max: 320 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, "invalid_email", "email is invalid");
  }
  return email;
}

export function getAllowedOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get("Origin");
  if (!origin) return null;
  if (origin.startsWith("chrome-extension://")) return origin;
  const allowed = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return allowed.includes(origin) ? origin : null;
}

export function corsHeaders(origin: string | null): Headers {
  const headers = new Headers();
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return headers;
}

export function withCors(response: Response, request: Request, env: Env): Response {
  const origin = getAllowedOrigin(request, env);
  if (!origin) return response;
  const headers = new Headers(response.headers);
  corsHeaders(origin).forEach((value, key) => headers.set(key, value));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export function parseNonNegativeInt(value: string | null, fallback: number): number {
  if (value === null || value === "") return fallback;
  if (!/^\d+$/.test(value)) return Number.NaN;
  return Number(value);
}
