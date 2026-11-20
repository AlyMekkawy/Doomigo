import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { Role } from '../../../common/enums/shared.enums';
import { CreateModeratorDto } from './create-moderator.dto';

const VALID = {
  name: 'Hana Hotel',
  email: 'hana@example.com',
  role: Role.HOTEL_MODERATOR,
  providerId: '665f1c2e8b3a4d5e6f708192',
  temporaryPassword: 'Temp1234',
};

const parse = async (body: Record<string, unknown>) => {
  const dto = plainToInstance(CreateModeratorDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((error) => error.property) };
};

describe('CreateModeratorDto (ACC-13)', () => {
  it('accepts a valid hotel or airline moderator', async () => {
    expect((await parse(VALID)).fields).toEqual([]);
    expect(
      (await parse({ ...VALID, role: Role.AIRLINE_MODERATOR })).fields,
    ).toEqual([]);
  });

  it('normalizes name and email as registration does', async () => {
    const { dto } = await parse({
      ...VALID,
      name: '  Hana Hotel  ',
      email: '  Hana@Example.COM ',
    });

    expect(dto.name).toBe('Hana Hotel');
    expect(dto.email).toBe('hana@example.com');
  });

  it.each([Role.TRAVELER, Role.ADMIN, 'MODERATOR', undefined])(
    'rejects role %p',
    async (role) => {
      expect((await parse({ ...VALID, role })).fields).toEqual(['role']);
    },
  );

  it.each(['not-an-id', '', undefined, 123])(
    'rejects providerId %p',
    async (providerId) => {
      expect((await parse({ ...VALID, providerId })).fields).toEqual([
        'providerId',
      ]);
    },
  );

  it.each([
    'short1',
    'lettersonly',
    '12345678',
    '',
    undefined,
    'é'.repeat(37) + '1',
  ])(
    'rejects a temporary password that breaks the password rule: %p',
    async (temporaryPassword) => {
      expect((await parse({ ...VALID, temporaryPassword })).fields).toEqual([
        'temporaryPassword',
      ]);
    },
  );

  it('rejects a blank name and an invalid email', async () => {
    expect((await parse({ ...VALID, name: '   ' })).fields).toEqual(['name']);
    expect((await parse({ ...VALID, email: 'nope' })).fields).toEqual([
      'email',
    ]);
  });

  it.each(['mustChangePassword', 'status', 'moderatorAssignment', 'password'])(
    'rejects the extra field %s',
    async (field) => {
      expect((await parse({ ...VALID, [field]: true })).fields).toEqual([
        field,
      ]);
    },
  );
});
