import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NetworkError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "../errors/domain-error.ts";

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

/** Translates transport-layer ApiError instances into typed DomainError subclasses. */
export function mapApiErrorToDomain(err: unknown): DomainError {
  if (err instanceof DomainError) return err;

  if (isApiErrorLike(err)) {
    if (err.status === 0 || err.code === "NETWORK_ERROR") {
      return new NetworkError(err.message);
    }
    switch (err.status) {
      case 401:
        return new UnauthorizedError(err.message, err.code);
      case 403:
        return new ForbiddenError(err.message, err.code);
      case 404:
        return new NotFoundError(err.message, err.code);
      case 409:
        return new ConflictError(err.message, err.code);
      case 400:
      case 422:
        return new ValidationError(err.message, extractFieldErrors(err.details), err.code);
      default:
        return new DomainError(err.code, err.message);
    }
  }

  const message =
    err instanceof Error ? err.message : "Something went wrong. Please try again.";
  return new DomainError("UNKNOWN_ERROR", message);
}
