import { env } from "cloudflare:test";
import worker from "../src/index";
import type { Env } from "../src/types";

declare module "cloudflare:test" {
  interface ProvidedEnv extends Env {}
}

export async function request(
  path: string,
  init: RequestInit = {},
  overrideEnv: Partial<Env> = {}
): Promise<Response> {
  const fullEnv: Env = { ...env, ...overrideEnv };
  const url = path.startsWith("http") ? path : `https://api.test${path}`;
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return worker.fetch(new Request(url, { ...init, headers }), fullEnv);
}

export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
