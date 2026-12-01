export class StaffSettingsError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export class UnauthorizedSettingsError extends StaffSettingsError {
  constructor(message = "Your session has expired.", code = "UNAUTHENTICATED") {
    super(code, message);
  }
}

export class ForbiddenSettingsError extends StaffSettingsError {
  constructor(message = "You don't have permission to view staff settings.", code = "FORBIDDEN") {
    super(code, message);
  }
}

export class AccountLockedSettingsError extends StaffSettingsError {
  constructor(
    message = "Too many incorrect password attempts. Your account is temporarily locked.",
    code = "ACCOUNT_LOCKED",
  ) {
    super(code, message);
  }
}

export class ValidationSettingsError extends StaffSettingsError {
  readonly fieldErrors: Record<string, string>;

  constructor(
    message = "Please check the highlighted fields.",
    fieldErrors: Record<string, string> = {},
    code = "VALIDATION_FAILED",
  ) {
    super(code, message);
    this.fieldErrors = fieldErrors;
  }
}

export class NetworkSettingsError extends StaffSettingsError {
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

/** Translates transport ApiError instances into typed staff-settings errors. */
export function mapSettingsApiError(err: unknown): StaffSettingsError {
  if (err instanceof StaffSettingsError) return err;

  if (isApiErrorLike(err)) {
    if (err.status === 0 || err.code === "NETWORK_ERROR") {
      return new NetworkSettingsError(err.message);
    }
    switch (err.status) {
      case 401:
        return new UnauthorizedSettingsError(err.message, err.code);
      case 403:
        return new ForbiddenSettingsError(err.message, err.code);
      case 423:
        return new AccountLockedSettingsError(err.message, err.code);
      case 400:
      case 422:
        return new ValidationSettingsError(err.message, extractFieldErrors(err.details), err.code);
      default:
        return new StaffSettingsError(err.code, err.message);
    }
  }

  return new StaffSettingsError(
    "UNKNOWN_ERROR",
    err instanceof Error ? err.message : "Something went wrong. Please try again.",
  );
}
