/** Backend error envelope: { statusCode, code, message, details }. VALIDATION_FAILED details are { field: string[] }. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export type ApiInit = {
  method?: string;
  /** JSON body, or FormData for uploads (multipart, the browser sets the boundary). */
  body?: unknown;
  /** Query string values; undefined and "" are left out. */
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Don't send the user to sign in on SESSION_EXPIRED (public pages treat it as "guest"). */
  noRedirect?: boolean;
};

/** "/flights/search" + { from: "CAI" } → "/flights/search?from=CAI". */
export function withQuery(path: string, query?: ApiInit["query"]): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${path}${path.includes("?") ? "&" : "?"}${qs}` : path;
}

/** Request options shared by the browser and server helpers. */
export function requestInit(init: ApiInit): RequestInit {
  const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
  return {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: init.body === undefined || isForm ? undefined : { "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : isForm ? (init.body as FormData) : JSON.stringify(init.body),
  };
}

/** Parses a backend response: the JSON body on success (undefined for 204), an ApiError otherwise. */
export async function readResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  const data = text ? safeJson(text) : undefined;
  if (!res.ok) {
    const body = (data ?? {}) as { code?: string; message?: string | string[]; details?: unknown };
    const message = Array.isArray(body.message) ? body.message.join(" ") : body.message;
    throw new ApiError(res.status, body.code ?? "UNKNOWN_ERROR", message ?? "Something went wrong. Please try again.", body.details);
  }
  return data as T;
}

/**
 * Browser-side fetch to the backend through the same-origin /api rewrite (next.config.ts), so the
 * httpOnly session cookies travel with it. Server Components use serverApi() from api.server.ts.
 * A 401 SESSION_EXPIRED sends the user to sign in again and back here afterwards (ACC-06, ACC-10).
 */
/**
 * True once an expired session is being sent to sign in. A dirty form's beforeunload handler
 * checks it so the forced redirect doesn't ask "Leave site?" (the draft can't be saved anyway).
 */
export let redirectingToSignIn = false;

export async function api<T = void>(path: string, init: ApiInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${withQuery(path, init.query)}`, { ...requestInit(init), credentials: "include" });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "We couldn't reach Doomigo. Check your connection and try again.");
  }
  try {
    return await readResponse<T>(res);
  } catch (err) {
    if (err instanceof ApiError && err.code === "SESSION_EXPIRED" && !init.noRedirect && typeof window !== "undefined") {
      const here = window.location.pathname + window.location.search;
      redirectingToSignIn = true;
      // A full load on purpose: it drops client state that belonged to the expired session.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/sign-in?reason=expired&next=${encodeURIComponent(here)}`);
    }
    throw err;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** First message per field from a field-keyed `details` object, for showing under form fields. */
export function fieldErrors(err: unknown): Record<string, string> {
  const details = err instanceof ApiError ? err.details : undefined;
  if (!details || typeof details !== "object" || Array.isArray(details)) return {};
  const out: Record<string, string> = {};
  for (const [field, messages] of Object.entries(details)) {
    if (Array.isArray(messages) && typeof messages[0] === "string") out[field] = messages[0];
  }
  return out;
}
