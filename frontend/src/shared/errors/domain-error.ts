/** Base typed error translated from transport failures by infrastructure adapters. */
export class DomainError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export class UnauthorizedError extends DomainError {
  constructor(message = "Your session is missing or expired.", code = "UNAUTHENTICATED") {
    super(code, message);
  }
}

export class ForbiddenError extends DomainError {
  constructor(message = "You do not have permission to access this resource.", code = "FORBIDDEN") {
    super(code, message);
  }
}

export class NotFoundError extends DomainError {
  constructor(message = "The requested resource was not found.", code = "NOT_FOUND") {
    super(code, message);
  }
}

export class ValidationError extends DomainError {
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

export class ConflictError extends DomainError {
  constructor(message = "This action conflicts with the current state.", code = "CONFLICT") {
    super(code, message);
  }
}

export class NetworkError extends DomainError {
  constructor(message = "We couldn't reach Doomigo. Check your connection and try again.") {
    super("NETWORK_ERROR", message);
  }
}
