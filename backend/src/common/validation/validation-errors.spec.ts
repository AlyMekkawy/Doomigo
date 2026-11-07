import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsString, ValidateNested, ValidationError } from 'class-validator';

import { RegisterDto } from '../../modules/auth/dto/register.dto';
import {
  BODY_FIELD,
  NOT_AN_OBJECT_MESSAGE,
  createValidationPipe,
  fieldValidationError,
  mustBeOneOf,
  toFieldErrors,
  validationFailed,
} from './validation-errors';

// GEN-02: the field-keyed envelope every form error uses.
const error = (
  property: string | undefined,
  constraints?: Record<string, string>,
  children: ValidationError[] = [],
): ValidationError =>
  Object.assign(new ValidationError(), { property, constraints, children });

class Address {
  @IsString({ message: 'City is required' })
  city: string;
}

class Traveler {
  @IsString({ message: 'Name is required' })
  name: string;

  @ValidateNested()
  @Type(() => Address)
  address: Address;

  @ValidateNested({ each: true })
  @Type(() => Address)
  previous: Address[];
}

const rejection = async (
  value: unknown,
  metatype: new () => object,
): Promise<Record<string, unknown>> => {
  try {
    await createValidationPipe().transform(value, { type: 'body', metatype });
  } catch (caught) {
    expect(caught).toBeInstanceOf(BadRequestException);
    return (caught as BadRequestException).getResponse() as Record<string, unknown>;
  }
  throw new Error('expected the pipe to reject the value');
};

describe('validation errors (GEN-02)', () => {
  describe('toFieldErrors', () => {
    it('keys messages by field, with dotted paths for nested and array fields', () => {
      const result = toFieldErrors([
        error('name', { isString: 'Name is required' }),
        error('address', undefined, [error('city', { isString: 'City is required' })]),
        error('previous', undefined, [
          error('0', undefined, [error('city', { isString: 'City is required' })]),
        ]),
      ]);

      expect(result).toEqual({
        name: ['Name is required'],
        'address.city': ['City is required'],
        'previous.0.city': ['City is required'],
      });
    });

    it('lists every distinct message of a field once, in declaration order', () => {
      // class-validator reports constraints bottom-up: for
      // @IsString @IsNotEmpty @MaxLength it lists maxLength first.
      const result = toFieldErrors([
        error('name', {
          maxLength: 'Name must be at most 100 characters',
          isNotEmpty: 'Name is required',
          isString: 'Name is required',
        }),
      ]);

      expect(result).toEqual({
        name: ['Name is required', 'Name must be at most 100 characters'],
      });
    });

    it('describes an unknown field in plain words', () => {
      const result = toFieldErrors([
        error('role', { whitelistValidation: 'property role should not exist' }),
      ]);

      expect(result).toEqual({ role: ['role is not an allowed field'] });
    });

    it('keys a problem with the whole request under body', () => {
      const result = toFieldErrors([
        error(undefined, {
          unknownValue: 'an unknown value was passed to the validate function',
        }),
      ]);

      expect(result).toEqual({ [BODY_FIELD]: [NOT_AN_OBJECT_MESSAGE] });
      expect(result).not.toHaveProperty('undefined');
    });
  });

  describe('error builders', () => {
    it('validationFailed builds the 400 envelope', () => {
      const exception = validationFailed({ email: ['Enter a valid email address'] });

      expect(exception).toBeInstanceOf(BadRequestException);
      expect(exception.getResponse()).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details: { email: ['Enter a valid email address'] },
      });
    });

    it('fieldValidationError reports one message on one field', () => {
      expect(
        fieldValidationError('currentPassword', 'Current password is incorrect').getResponse(),
      ).toEqual(
        expect.objectContaining({
          code: 'VALIDATION_FAILED',
          details: { currentPassword: ['Current password is incorrect'] },
        }),
      );
    });

    it('mustBeOneOf lists the allowed values', () => {
      expect(mustBeOneOf('Role', { A: 'ADMIN', T: 'TRAVELER' })).toBe(
        'Role must be one of: ADMIN, TRAVELER',
      );
    });
  });

  describe('createValidationPipe', () => {
    it('reports every invalid register field with one copy of each message', async () => {
      const body = await rejection({}, RegisterDto);

      expect(body.code).toBe('VALIDATION_FAILED');
      expect(body.details).toEqual({
        name: ['Name is required', 'Name must be at most 100 characters'],
        email: ['Enter a valid email address'],
        password: [
          'Password is required',
          'Password must be at least 8 characters and contain a letter and a digit',
        ],
        acceptedTerms: ['You must accept the terms and privacy policy'],
      });
    });

    it('reports nested and array item fields by path', async () => {
      const body = await rejection(
        { name: 'Jane', address: { city: 1 }, previous: [{ city: 'Cairo' }, {}] },
        Traveler,
      );

      expect(body.details).toEqual({
        'address.city': ['City is required'],
        'previous.1.city': ['City is required'],
      });
    });

    it('rejects fields the form does not have', async () => {
      const body = await rejection(
        {
          name: 'Jane',
          email: 'jane@example.com',
          password: 'secret123',
          acceptedTerms: true,
          role: 'ADMIN',
        },
        RegisterDto,
      );

      expect(body.details).toEqual({ role: ['role is not an allowed field'] });
    });

    it('reports the form fields for a JSON array body, never an "undefined" key', async () => {
      const body = await rejection([], RegisterDto);
      const details = body.details as Record<string, string[]>;

      expect(details).not.toHaveProperty('undefined');
      expect(Object.keys(details).sort()).toEqual(
        ['acceptedTerms', 'email', 'name', 'password'],
      );
    });
  });
});
