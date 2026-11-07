import {
  BadRequestException,
  HttpStatus,
  ValidationError,
  ValidationPipe,
} from '@nestjs/common';

// GEN-02: every form error uses one envelope, so the frontend can show each
// message next to its field:
// { statusCode: 400, code: 'VALIDATION_FAILED', message, details: { field: [messages] } }
// Nested fields use dotted paths ("parent.child", "items.0.name"); problems with the
// request as a whole are keyed under BODY_FIELD.
export type FieldErrors = Record<string, string[]>;

export const VALIDATION_FAILED = 'VALIDATION_FAILED';
export const VALIDATION_FAILED_MESSAGE = 'Validation failed';
export const BODY_FIELD = 'body';

export const NOT_AN_OBJECT_MESSAGE = 'Request body must be a JSON object';
export const INVALID_JSON_MESSAGE = 'Request body must be valid JSON';

export const validationFailed = (details: FieldErrors) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: VALIDATION_FAILED,
    message: VALIDATION_FAILED_MESSAGE,
    details,
  });

// Display-ready message for an enum field, e.g. "Role must be one of: TRAVELER, ADMIN".
export const mustBeOneOf = (label: string, values: object) =>
  `${label} must be one of: ${Object.values(values).join(', ')}`;

// For checks a DTO cannot express (e.g. "current password is incorrect").
export const fieldValidationError = (field: string, message: string) =>
  validationFailed({ [field]: [message] });

// class-validator lists constraints in reverse declaration order (decorators apply
// bottom-up); reversing restores the DTO's top-to-bottom order, so the first message
// a form shows is the first rule written (usually "... is required").
const messagesOf = (error: ValidationError, path: string): string[] =>
  Object.entries(error.constraints ?? {})
    .reverse()
    .map(([name, message]) => {
      if (name === 'whitelistValidation') return `${path} is not an allowed field`;
      if (name === 'unknownValue') return NOT_AN_OBJECT_MESSAGE;
      return message;
    });

const addMessages = (result: FieldErrors, path: string, messages: string[]) => {
  const existing = result[path] ?? [];
  // Two validators often share one message (e.g. IsString + IsNotEmpty: "Name is required").
  const unique = messages.filter((message) => !existing.includes(message));
  result[path] = [...existing, ...new Set(unique)];
};

// Flattens class-validator errors into { 'field' | 'parent.child': [messages] }.
export const toFieldErrors = (
  errors: ValidationError[],
  parentPath = '',
  result: FieldErrors = {},
): FieldErrors => {
  for (const error of errors) {
    // A missing property means the value as a whole failed (e.g. an array body).
    const property =
      error.property === undefined || error.property === ''
        ? undefined
        : String(error.property);
    const path = property
      ? parentPath
        ? `${parentPath}.${property}`
        : property
      : parentPath || BODY_FIELD;

    if (error.constraints) addMessages(result, path, messagesOf(error, path));
    if (error.children?.length) toFieldErrors(error.children, path, result);
  }
  return result;
};

export const createValidationPipe = (): ValidationPipe =>
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) => validationFailed(toFieldErrors(errors)),
  });
