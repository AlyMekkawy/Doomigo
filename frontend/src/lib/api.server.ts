import { cookies } from "next/headers";
import { ApiError, readResponse, requestInit, withQuery, type ApiInit } from "./api";

/**
 * F-01 · Backend fetch for Server Components and route handlers. It calls the backend directly
 * (BACKEND_URL) and forwards the visitor's cookies, so the session works on the server too.
 * Server only: importing it from a "use client" file fails the build (next/headers).
 * Reading cookies makes the page render on every request; cached (ISR) pages use publicApi instead.
 * shortcut: a silent token refresh during this call isn't passed back to the browser; the next
 * browser-side api() call refreshes it instead. Move refresh to proxy.ts if that ever matters.
 */
export async function serverApi<T = void>(path: string, init: ApiInit = {}): Promise<T> {
  const cookie = (await cookies()).toString();
  return backend<T>(path, init, { headers: cookie ? { cookie } : {}, cache: "no-store" });
}

/**
 * Backend fetch as a signed-out visitor, for cached (ISR) pages and shared reference data
 * (docs/RENDERING.md). It sends no cookies, so the result can be shared between visitors. Without
 * `revalidate`, caching follows the page; with it, Next keeps this response for that many seconds,
 * even on a page that renders per request.
 */
export async function publicApi<T = void>(path: string, init: ApiInit = {}, { revalidate }: { revalidate?: number } = {}): Promise<T> {
  return backend<T>(path, init, { headers: {}, ...(revalidate === undefined ? {} : { next: { revalidate } }) });
}

type Extra = { headers: Record<string, string>; cache?: RequestCache; next?: { revalidate: number } };

async function backend<T>(path: string, init: ApiInit, extra: Extra): Promise<T> {
  const base = requestInit(init);
  let res: Response;
  try {
    res = await fetch(`${process.env.BACKEND_URL ?? "http://localhost:3000"}/api${withQuery(path, init.query)}`, {
      ...base,
      headers: { ...(base.headers as Record<string, string> | undefined), ...extra.headers },
      ...(extra.cache ? { cache: extra.cache } : {}),
      ...(extra.next ? { next: extra.next } : {}),
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "We couldn't reach Doomigo. Please try again.");
  }
  return readResponse<T>(res);
}
