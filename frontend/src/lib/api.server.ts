import { cookies } from "next/headers";
import { ApiError, readResponse, requestInit, withQuery, type ApiInit } from "./api";

/**
 * F-01 · Backend fetch for Server Components and route handlers. It calls the backend directly
 * (BACKEND_URL) and forwards the visitor's cookies, so the session works on the server too.
 * Server only: importing it from a "use client" file fails the build (next/headers).
 * shortcut: a silent token refresh during this call isn't passed back to the browser; the next
 * browser-side api() call refreshes it instead. Move refresh to proxy.ts if that ever matters.
 */
export async function serverApi<T = void>(path: string, init: ApiInit = {}): Promise<T> {
  const cookie = (await cookies()).toString();
  const base = requestInit(init);
  let res: Response;
  try {
    res = await fetch(`${process.env.BACKEND_URL ?? "http://localhost:3000"}/api${withQuery(path, init.query)}`, {
      ...base,
      headers: { ...(base.headers as Record<string, string> | undefined), ...(cookie ? { cookie } : {}) },
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "We couldn't reach Doomigo. Please try again.");
  }
  return readResponse<T>(res);
}
