// GEN-14: the API documentation (/api/docs) is organized: every route sits in exactly
// one described group, groups come in a fixed order, and every route has a summary.
import { OpenAPIObject } from '@nestjs/swagger';

import { API_TAGS, createSwaggerDocument } from '../src/swagger.setup';
import { TestApp, createTestApp } from './utils/test-app';

jest.setTimeout(120_000);

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

interface Operation {
  route: string;
  tags?: string[];
  summary?: string;
}

describe('API information architecture (GEN-14, e2e)', () => {
  let testApp: TestApp;
  let document: OpenAPIObject;
  let operations: Operation[];

  beforeAll(async () => {
    testApp = await createTestApp();
    document = createSwaggerDocument(testApp.app);
    operations = Object.entries(document.paths).flatMap(([path, item]) =>
      METHODS.filter((method) => item[method]).map((method) => ({
        route: `${method.toUpperCase()} ${path}`,
        tags: item[method]?.tags,
        summary: item[method]?.summary,
      })),
    );
  });

  afterAll(async () => {
    await testApp?.close();
  });

  const tagNames = API_TAGS.map((tag) => tag.name) as string[];

  it('documents the routes', () => {
    expect(operations.length).toBeGreaterThan(10);
  });

  it('puts every route in exactly one known group', () => {
    const misplaced = operations.filter(
      (op) => op.tags?.length !== 1 || !tagNames.includes(op.tags[0]),
    );

    expect(misplaced).toEqual([]);
  });

  it('gives every route a summary', () => {
    expect(operations.filter((op) => !op.summary?.trim())).toEqual([]);
  });

  it('describes every group and lists them in a fixed order', () => {
    expect(document.tags).toEqual(
      API_TAGS.map((tag) => ({ name: tag.name, description: tag.description })),
    );
    for (const tag of API_TAGS) expect(tag.description.trim()).not.toBe('');
  });

  it('has no empty groups', () => {
    const used = new Set(operations.flatMap((op) => op.tags ?? []));

    expect(tagNames.filter((name) => !used.has(name))).toEqual([]);
  });

  it('serves every documented route under /api', () => {
    expect(Object.keys(document.paths).filter((path) => !path.startsWith('/api/'))).toEqual(
      [],
    );
  });

  it('keeps the scaffold route out of the docs and files health under health', () => {
    expect(document.paths['/api']).toBeUndefined();
    expect(document.paths['/api/health']?.get?.tags).toEqual(['health']);
  });
});
