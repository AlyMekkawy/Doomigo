import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CreateCommentDto } from './create-comment.dto';

// Mirrors the global ValidationPipe (transform: true, whitelist, forbidNonWhitelisted).
const parse = async (body: Record<string, unknown>) => {
  const dto = plainToInstance(CreateCommentDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

describe('CreateCommentDto (BLG-05)', () => {
  it('accepts a comment and trims it', async () => {
    const { dto, fields } = await parse({ body: '  Nice post  ' });

    expect(fields).toEqual([]);
    expect(dto.body).toBe('Nice post');
  });

  it('accepts exactly 500 characters, counted after trimming', async () => {
    expect((await parse({ body: 'a'.repeat(500) })).fields).toEqual([]);
    expect((await parse({ body: ` ${'a'.repeat(500)} ` })).fields).toEqual([]);
  });

  it.each([
    ['missing', {}],
    ['empty', { body: '' }],
    ['whitespace only', { body: '   \n\t ' }],
    ['501 characters', { body: 'a'.repeat(501) }],
    ['a number', { body: 42 }],
    ['null', { body: null }],
  ])('rejects a body that is %s', async (_label, body) => {
    expect((await parse(body)).fields).toEqual(['body']);
  });

  it('rejects client-supplied author or post fields', async () => {
    const { fields } = await parse({
      body: 'ok',
      authorUserId: 'x',
      postId: 'y',
    });

    expect(fields).toEqual(expect.arrayContaining(['authorUserId', 'postId']));
  });
});
