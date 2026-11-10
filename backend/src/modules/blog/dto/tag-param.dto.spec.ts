import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { TagParamDto } from './tag-param.dto';

// Mirrors the global ValidationPipe (transform: true, whitelist, forbidNonWhitelisted).
const parse = async (params: Record<string, unknown>) => {
  const dto = plainToInstance(TagParamDto, params);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

describe('TagParamDto (BLG-08)', () => {
  it('trims and lowercases the tag like stored tags', async () => {
    const { dto, fields } = await parse({ tag: '  Food Tour ' });

    expect(fields).toEqual([]);
    expect(dto.tag).toBe('food tour');
  });

  it('accepts a tag of exactly 30 characters', async () => {
    expect((await parse({ tag: 'a'.repeat(30) })).fields).toEqual([]);
  });

  it('rejects a tag over 30 characters, counted after trimming', async () => {
    expect((await parse({ tag: 'a'.repeat(31) })).fields).toEqual(['tag']);
    expect((await parse({ tag: `  ${'a'.repeat(30)}  ` })).fields).toEqual([]);
  });

  it('ignores a blank tag, like GET /api/posts?tag=', async () => {
    const { dto, fields } = await parse({ tag: '   ' });

    expect(fields).toEqual([]);
    expect(dto.tag).toBeUndefined();
  });
});
