import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { UpdateCommentDto } from './update-comment.dto';

const parse = async (body: Record<string, unknown>) => {
  const dto = plainToInstance(UpdateCommentDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

describe('UpdateCommentDto (BLG-07)', () => {
  it('accepts a body and trims it', async () => {
    const { dto, fields } = await parse({ body: '  Edited  ' });

    expect(fields).toEqual([]);
    expect(dto.body).toBe('Edited');
  });

  it.each([
    ['missing', {}],
    ['empty', { body: '' }],
    ['whitespace only', { body: '   ' }],
    ['not a string', { body: 5 }],
    ['over 500 characters', { body: 'a'.repeat(501) }],
    ['an unknown field', { body: 'ok', extra: 1 }],
  ])('rejects a body that is %s', async (_label, body) => {
    expect((await parse(body)).fields.length).toBeGreaterThan(0);
  });
});
