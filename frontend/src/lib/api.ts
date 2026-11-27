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

/**
 * Browser-side fetch to the backend through the same-origin /api rewrite (next.config.ts).
 * shortcut: client only, no cookie forwarding for Server Components; F-01 adds that.
 */
export async function api<T = void>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      credentials: "include",
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "We couldn't reach Doomigo. Check your connection and try again.");
  }
  const text = await res.text();
  const data = text ? safeJson(text) : undefined;
  if (!res.ok) {
    const body = (data ?? {}) as { code?: string; message?: string | string[]; details?: unknown };
    const message = Array.isArray(body.message) ? body.message.join(" ") : body.message;
    throw new ApiError(res.status, body.code ?? "UNKNOWN_ERROR", message ?? "Something went wrong. Please try again.", body.details);
  }
  return data as T;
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
