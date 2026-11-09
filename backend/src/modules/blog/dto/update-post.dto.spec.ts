import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { UpdatePostDto } from './update-post.dto';

// Mirrors the global ValidationPipe (transform: true, whitelist, forbidNonWhitelisted).
const parse = async (body: Record<string, unknown>) => {
  const dto = plainToInstance(UpdatePostDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

describe('UpdatePostDto (BLG-04)', () => {
  it('accepts an empty body (the controller asks for at least one field)', async () => {
    expect((await parse({})).fields).toEqual([]);
  });

  it('accepts and trims a partial edit', async () => {
    const { dto, fields } = await parse({ title: '  New title  ' });

    expect(fields).toEqual([]);
    expect(dto.title).toBe('New title');
    expect(dto.body).toBeUndefined();
  });

  it('rejects a blank, null or too long title and body', async () => {
    expect((await parse({ title: '   ' })).fields).toEqual(['title']);
    expect((await parse({ title: null })).fields).toEqual(['title']);
    expect((await parse({ title: 'a'.repeat(201) })).fields).toEqual(['title']);
    expect((await parse({ body: '' })).fields).toEqual(['body']);
    expect((await parse({ body: 'a'.repeat(50_001) })).fields).toEqual([
      'body',
    ]);
  });

  it('normalises tags and allows clearing them', async () => {
    const { dto, fields } = await parse({ tags: [' Cairo ', 'cairo', 'Food'] });
    expect(fields).toEqual([]);
    expect(dto.tags).toEqual(['cairo', 'food']);

    expect((await parse({ tags: [] })).fields).toEqual([]);
  });

  it('rejects more than 5 distinct tags or invalid tags', async () => {
    expect(
      (await parse({ tags: ['a', 'b', 'c', 'd', 'e', 'f'] })).fields,
    ).toEqual(['tags']);
    expect((await parse({ tags: ['  '] })).fields).toEqual(['tags']);
    expect((await parse({ tags: 'cairo' })).fields).toEqual(['tags']);
  });

  it('accepts DRAFT and PUBLISHED only', async () => {
    expect((await parse({ status: 'PUBLISHED' })).fields).toEqual([]);
    expect((await parse({ status: 'DRAFT' })).fields).toEqual([]);
    expect((await parse({ status: 'ARCHIVED' })).fields).toEqual(['status']);
  });

  it('rejects fields that cannot be edited here', async () => {
    expect((await parse({ images: [] })).fields).toEqual(['images']);
    expect((await parse({ slug: 'x' })).fields).toEqual(['slug']);
    expect((await parse({ likeCount: 9 })).fields).toEqual(['likeCount']);
    expect((await parse({ authorUserId: 'x' })).fields).toEqual([
      'authorUserId',
    ]);
  });
});
