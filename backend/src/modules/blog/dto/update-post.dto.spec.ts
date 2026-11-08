import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import {
  MAX_BLOG_TITLE_LENGTH,
  MAX_TAGS_PER_POST,
} from '../../../config/business.constants';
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
  it('accepts a partial update', async () => {
    const { dto, fields } = await parse({ title: '  New  ' });

    expect(fields).toEqual([]);
    expect(dto.title).toBe('New');
    expect(dto.body).toBeUndefined();
  });

  it('accepts an empty tag list to clear tags', async () => {
    const { fields } = await parse({ tags: [] });
    expect(fields).toEqual([]);
  });

  it('normalises tags like creation', async () => {
    const { dto, fields } = await parse({ tags: [' Cairo ', 'cairo'] });

    expect(fields).toEqual([]);
    expect(dto.tags).toEqual(['cairo']);
  });

  it('rejects a blank or too long title', async () => {
    expect((await parse({ title: '   ' })).fields).toEqual(['title']);
    expect(
      (await parse({ title: 'x'.repeat(MAX_BLOG_TITLE_LENGTH + 1) })).fields,
    ).toEqual(['title']);
  });

  it('rejects null values', async () => {
    expect((await parse({ body: null })).fields).toEqual(['body']);
  });

  it('rejects an invalid status', async () => {
    expect((await parse({ status: 'ARCHIVED' })).fields).toEqual(['status']);
  });

  it('rejects too many distinct tags', async () => {
    const tags = Array.from({ length: MAX_TAGS_PER_POST + 1 }, (_, i) => `t${i}`);
    expect((await parse({ tags })).fields).toEqual(['tags']);
  });

  it('rejects images and slug', async () => {
    const { fields } = await parse({ images: [], slug: 'x' });
    expect(fields.sort()).toEqual(['images', 'slug']);
  });
});
