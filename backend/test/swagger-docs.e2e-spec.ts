// The API documentation (Swagger, /api/docs): every endpoint is documented and can be tried from
// the page. Walks every route Nest registered and checks it against the generated OpenAPI
// document, so an endpoint added without documentation fails here.
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { ModulesContainer } from '@nestjs/core';
import type { OpenAPIObject } from '@nestjs/swagger';
import { getMetadataStorage } from 'class-validator';
import request from 'supertest';

import { setupSwagger } from '../src/swagger';
import { TestApp, createTestApp } from './utils/test-app';

jest.setTimeout(120_000);

type Operation = {
  summary?: string;
  tags?: string[];
  parameters?: { in: string; name: string }[];
  requestBody?: { content?: Record<string, { schema?: SchemaRef }> };
  responses?: Record<string, { description?: string }>;
  security?: Record<string, string[]>[];
};
type SchemaRef = {
  $ref?: string;
  properties?: Record<string, { format?: string }>;
};

// Routes with nothing to reject: logout always succeeds (even without a session), and the
// currency list is public with no parameters.
const NO_ERROR_RESPONSES = new Set([
  'POST /api/auth/logout',
  'GET /api/currencies',
  'GET /api/countries', // a fixed list with no parameters, like the currencies
]);

interface Route {
  id: string; // "GET /api/flights/:id"
  docPath: string; // "/api/flights/{id}"
  method: string; // "get"
  guards: string[];
  body?: Function;
  query?: Function;
  handler: string;
}

// Every route Nest registered, with its guards and the DTO classes of its @Body / @Query.
const listRoutes = (testApp: TestApp): Route[] => {
  const routes: Route[] = [];
  for (const moduleRef of testApp.app.get(ModulesContainer).values()) {
    for (const wrapper of moduleRef.controllers.values()) {
      const controller = wrapper.metatype as Function | null;
      if (!controller) continue;
      const base =
        (Reflect.getMetadata(PATH_METADATA, controller) as string) ?? '';
      const classGuards: Function[] =
        Reflect.getMetadata(GUARDS_METADATA, controller) ?? [];
      const proto = controller.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const fn = proto[name];
        if (name === 'constructor' || typeof fn !== 'function') continue;
        const verb = Reflect.getMetadata(METHOD_METADATA, fn) as
          RequestMethod | undefined;
        const sub = Reflect.getMetadata(PATH_METADATA, fn) as
          string | undefined;
        if (verb === undefined || sub === undefined) continue;
        const path =
          '/' +
          ['api', base, sub].join('/').split('/').filter(Boolean).join('/');
        const method = RequestMethod[verb].toLowerCase();
        const guards = [
          ...classGuards,
          ...((Reflect.getMetadata(GUARDS_METADATA, fn) as Function[]) ?? []),
        ].map((guard) => guard.name);
        const args = (Reflect.getMetadata(
          ROUTE_ARGS_METADATA,
          controller,
          name,
        ) ?? {}) as Record<string, { index: number }>;
        const types = (Reflect.getMetadata(
          'design:paramtypes',
          controller.prototype,
          name,
        ) ?? []) as Function[];
        const dtoOf = (kind: RouteParamtypes) => {
          const arg = Object.entries(args).find(
            ([key]) => Number(key.split(':')[0]) === kind,
          )?.[1];
          const type = arg ? types[arg.index] : undefined;
          return type &&
            ![String, Number, Object, Boolean].includes(type as never)
            ? type
            : undefined;
        };
        routes.push({
          id: `${method.toUpperCase()} ${path}`,
          docPath: path.replace(/:(\w+)/g, '{$1}'),
          method,
          guards,
          body: dtoOf(RouteParamtypes.BODY),
          query: dtoOf(RouteParamtypes.QUERY),
          handler: `${controller.name}.${name}`,
        });
      }
    }
  }
  return routes;
};

// The fields class-validator checks on a DTO (its own and inherited ones): exactly what a client
// may send, so each must be documented.
const validatedFields = (dto: Function): string[] => {
  const fields = new Set<string>();
  const storage = getMetadataStorage();
  for (
    let cls: Function | null = dto;
    cls && cls !== Object && cls.prototype;
    cls = Object.getPrototypeOf(cls) as Function | null
  ) {
    for (const meta of storage.getTargetValidationMetadatas(
      cls,
      '',
      true,
      false,
    )) {
      fields.add(meta.propertyName);
    }
  }
  return [...fields];
};

describe('API documentation (Swagger, /api/docs)', () => {
  let testApp: TestApp;
  let doc: OpenAPIObject;
  let routes: Route[];

  const operation = (route: Route) =>
    (doc.paths[route.docPath] as Record<string, Operation> | undefined)?.[
      route.method
    ];
  const schemaOf = (ref?: SchemaRef) =>
    ref?.$ref
      ? (doc.components?.schemas?.[ref.$ref.split('/').pop()!] as SchemaRef)
      : ref;
  // "<route>: <problem>" for every route breaking a rule; [] when all comply.
  const problems = (check: (route: Route, op: Operation) => string | null) =>
    routes.flatMap((route) => {
      const op = operation(route);
      const problem = op ? check(route, op) : 'not in the document';
      return problem ? [`${route.id} (${route.handler}): ${problem}`] : [];
    });

  beforeAll(async () => {
    // Mounted before init, as main.ts does.
    testApp = await createTestApp({
      beforeInit: (app) => {
        doc = setupSwagger(app);
      },
    });
    routes = listRoutes(testApp);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('serves the documentation page at /api/docs and the OpenAPI document at /api/docs-json', async () => {
    const http = () => request(testApp.app.getHttpServer());

    const page = await http().get('/api/docs').redirects(1);
    expect(page.status).toBe(200);
    expect(page.text).toContain('swagger-ui');

    const json = await http().get('/api/docs-json');
    expect(json.status).toBe(200);
    expect(Object.keys(json.body.paths as object).length).toBe(
      Object.keys(doc.paths).length,
    );
  });

  it('finds the routes to check', () => {
    // A guard against this test silently checking nothing.
    expect(routes.length).toBeGreaterThan(100);
  });

  it('documents every route', () => {
    expect(problems(() => null)).toEqual([]);
  });

  it('gives every operation a summary and a tag', () => {
    expect(
      problems((_route, op) =>
        !op.summary ? 'no summary' : !op.tags?.length ? 'no tag' : null,
      ),
    ).toEqual([]);
  });

  it('describes a success response and the error responses of every operation', () => {
    expect(
      problems((route, op) => {
        const codes = Object.keys(op.responses ?? {});
        if (!codes.some((code) => code.startsWith('2')))
          return 'no 2xx response';
        const undescribed = codes.filter(
          (code) => !op.responses![code].description,
        );
        if (undescribed.length)
          return `no description for ${undescribed.join(', ')}`;
        if (
          !NO_ERROR_RESPONSES.has(route.id) &&
          !codes.some((code) => /^[45]/.test(code))
        ) {
          return 'no error response';
        }
        return null;
      }),
    ).toEqual([]);
  });

  it('declares every path parameter', () => {
    expect(
      problems((route, op) => {
        const declared = (op.parameters ?? [])
          .filter((param) => param.in === 'path')
          .map((param) => param.name);
        const missing = [...route.docPath.matchAll(/\{(\w+)\}/g)]
          .map((match) => match[1])
          .filter((name) => !declared.includes(name));
        return missing.length
          ? `undeclared path params ${missing.join(', ')}`
          : null;
      }),
    ).toEqual([]);
  });

  it('marks every route that needs a session with a cookie scheme that exists', () => {
    const schemes = Object.keys(doc.components?.securitySchemes ?? {});
    expect(
      problems((route, op) => {
        const used = (op.security ?? []).flatMap((entry) => Object.keys(entry));
        if (route.guards.includes('JwtAuthGuard') && used.length === 0) {
          return 'needs a session but has no security';
        }
        const unknown = used.filter((name) => !schemes.includes(name));
        return unknown.length
          ? `unknown security scheme ${unknown.join(', ')}`
          : null;
      }),
    ).toEqual([]);
  });

  it('documents every field a request body accepts', () => {
    expect(
      problems((route, op) => {
        if (!route.body) return null;
        const content = Object.values(op.requestBody?.content ?? {});
        if (content.length === 0)
          return `no request body for ${route.body.name}`;
        const documented = new Set(
          content.flatMap((entry) =>
            Object.keys(schemaOf(entry.schema)?.properties ?? {}),
          ),
        );
        const missing = validatedFields(route.body).filter(
          (field) => !documented.has(field),
        );
        return missing.length
          ? `${route.body.name} fields not documented: ${missing.join(', ')}`
          : null;
      }),
    ).toEqual([]);
  });

  it('documents every query parameter', () => {
    expect(
      problems((route, op) => {
        if (!route.query) return null;
        const documented = new Set(
          (op.parameters ?? [])
            .filter((param) => param.in === 'query')
            .map((param) => param.name),
        );
        const missing = validatedFields(route.query).filter(
          (field) => !documented.has(field),
        );
        return missing.length
          ? `${route.query.name} query params not documented: ${missing.join(', ')}`
          : null;
      }),
    ).toEqual([]);
  });

  it('lets every upload be tried with a file field (GEN-08)', () => {
    const uploads = routes.filter(
      (route) => route.method === 'post' && route.docPath.endsWith('/images'),
    );
    expect(uploads.length).toBeGreaterThan(0);
    for (const route of uploads) {
      const multipart =
        operation(route)?.requestBody?.content?.['multipart/form-data'];
      const fields = Object.values(
        schemaOf(multipart?.schema)?.properties ?? {},
      );
      expect({
        route: route.id,
        binary: fields.some((field) => field.format === 'binary'),
      }).toEqual({ route: route.id, binary: true });
    }
  });
});
