import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CreatePostDto } from './create-post.dto';

// Mirrors the global ValidationPipe (transform: true, whitelist, forbidNonWhitelisted).
const parse = async (body: Record<string, unknown>) => {
  const dto = plainToInstance(CreatePostDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

describe('CreatePostDto (BLG-01, BLG-08)', () => {
  it('trims, lowercases and de-duplicates tags before counting them', async () => {
    const { dto, fields } = await parse({
      title: 'T',
      body: 'B',
      tags: [' Cairo ', 'cairo', 'b', 'c', 'd', 'e', 'B'],
    });

    expect(fields).toEqual([]);
    expect(dto.tags).toEqual(['cairo', 'b', 'c', 'd', 'e']);
  });

  it('rejects more than 5 distinct tags', async () => {
    const { fields } = await parse({
      title: 'T',
      body: 'B',
      tags: ['a', 'b', 'c', 'd', 'e', 'f'],
    });

    expect(fields).toEqual(['tags']);
  });

  it('rejects blank tags and tags over 30 characters', async () => {
    expect(
      (await parse({ title: 'T', body: 'B', tags: ['  '] })).fields,
    ).toEqual(['tags']);
    expect(
      (await parse({ title: 'T', body: 'B', tags: ['a'.repeat(31)] })).fields,
    ).toEqual(['tags']);
  });

  it('rejects images, which belong to BLG-10', async () => {
    const { fields } = await parse({ title: 'T', body: 'B', images: [] });

    expect(fields).toEqual(['images']);
  });
});
