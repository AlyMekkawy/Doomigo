export class AuditLogsError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export class UnauthorizedAuditError extends AuditLogsError {
  constructor(message = "Your session has expired.", code = "UNAUTHENTICATED") {
    super(code, message);
  }
}

export class ForbiddenAuditError extends AuditLogsError {
  constructor(message = "Only administrators can view audit logs.", code = "FORBIDDEN") {
    super(code, message);
  }
}

export class ValidationAuditError extends AuditLogsError {
  readonly fieldErrors: Record<string, string>;

  constructor(
    message = "Please check the audit log filter values.",
    fieldErrors: Record<string, string> = {},
    code = "VALIDATION_FAILED",
  ) {
    super(code, message);
    this.fieldErrors = fieldErrors;
  }
}

export class NetworkAuditError extends AuditLogsError {
  constructor(message = "We couldn't reach Doomigo. Check your connection and try again.") {
    super("NETWORK_ERROR", message);
  }
}

type ApiErrorLike = Error & {
  status: number;
  code: string;
  details?: unknown;
};

function isApiErrorLike(err: unknown): err is ApiErrorLike {
  return (
    err instanceof Error &&
    typeof (err as Partial<ApiErrorLike>).status === "number" &&
    typeof (err as Partial<ApiErrorLike>).code === "string"
  );
}

function extractFieldErrors(details: unknown): Record<string, string> {
  if (!details || typeof details !== "object" || Array.isArray(details)) return {};
  const out: Record<string, string> = {};
  for (const [field, messages] of Object.entries(details)) {
    if (Array.isArray(messages) && typeof messages[0] === "string") out[field] = messages[0];
  }
  return out;
}

/** Translates transport ApiError instances into typed audit-log errors. */
export function mapAuditApiError(err: unknown): AuditLogsError {
  if (err instanceof AuditLogsError) return err;

  if (isApiErrorLike(err)) {
    if (err.status === 0 || err.code === "NETWORK_ERROR") {
      return new NetworkAuditError(err.message);
    }
    switch (err.status) {
      case 401:
        return new UnauthorizedAuditError(err.message, err.code);
      case 403:
        return new ForbiddenAuditError(err.message, err.code);
      case 400:
      case 422:
        return new ValidationAuditError(err.message, extractFieldErrors(err.details), err.code);
      default:
        return new AuditLogsError(err.code, err.message);
    }
  }

  return new AuditLogsError(
    "UNKNOWN_ERROR",
    err instanceof Error ? err.message : "Something went wrong. Please try again.",
  );
}
