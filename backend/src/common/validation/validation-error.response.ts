import { ApiProperty } from '@nestjs/swagger';

import { VALIDATION_FAILED, VALIDATION_FAILED_MESSAGE } from './validation-errors';

// GEN-02: Swagger schema of the 400 envelope every form error uses.
export class ValidationErrorResponse {
  @ApiProperty({ example: 400 })
  statusCode: number;

  @ApiProperty({ example: VALIDATION_FAILED })
  code: string;

  @ApiProperty({ example: VALIDATION_FAILED_MESSAGE })
  message: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
    description:
      'Messages per invalid field, keyed by field name ("parent.child" for nested fields). ' +
      '"body" holds problems with the request as a whole.',
    example: {
      email: ['Enter a valid email address'],
      password: [
        'Password must be at least 8 characters and contain a letter and a digit',
      ],
    },
  })
  details: Record<string, string[]>;
}
