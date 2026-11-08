import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  Injectable,
  Param,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';

import { configureApp } from '../src/app.setup';
import { RequireConfirmation } from '../src/common/confirmation/require-confirmation.decorator';

// Stand-in for JwtAuthGuard: a request is "signed in" when it sends x-test-user.
@Injectable()
class TestAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (!context.switchToHttp().getRequest<Request>().headers['x-test-user']) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: 'UNAUTHENTICATED',
        message: 'Authentication required',
      });
    }
    return true;
  }
}

const deleted: string[] = [];

// Test-only route: no feature DELETE / cancel route exists yet (FLT-26, HTL-21, BLG, ITN).
@Controller('test-things')
class TestThingsController {
  @Delete(':id')
  @RequireConfirmation()
  @UseGuards(TestAuthGuard)
  remove(@Param('id') id: string) {
    deleted.push(id);
    return { deleted: id };
  }
}

// GEN-03: destructive routes run only after the client confirmed with ?confirm=true.
describe('@RequireConfirmation() (GEN-03)', () => {
  let uploadDir: string;
  let app: NestExpressApplication;

  const remove = (query: Record<string, string> = {}, signedIn = true) => {
    const req = request(app.getHttpServer()).delete('/api/test-things/42').query(query);
    return signedIn ? req.set('x-test-user', 'jane') : req;
  };

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'doomigo-confirm-e2e-'));
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ UPLOAD_DIR: uploadDir })],
        }),
      ],
      controllers: [TestThingsController],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  beforeEach(() => {
    deleted.length = 0;
  });

  afterAll(async () => {
    await app?.close();
    await rm(uploadDir, { recursive: true, force: true });
  });

  it('runs the action with confirm=true', async () => {
    const res = await remove({ confirm: 'true' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: '42' });
    expect(deleted).toEqual(['42']);
  });

  it.each([
    ['without confirm', {}],
    ['with confirm=false', { confirm: 'false' }],
    ['with confirm=yes', { confirm: 'yes' }],
  ])('refuses the action %s and does nothing', async (_label, query) => {
    const res = await remove(query);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      statusCode: 400,
      code: 'CONFIRMATION_REQUIRED',
      message: expect.stringContaining('confirm=true'),
    });
    expect(deleted).toEqual([]);
  });

  it('checks the session before the confirmation', async () => {
    const res = await remove({}, false);

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
  });

  it('documents the required confirm query parameter and the 400 response', () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const operation = document.paths['/api/test-things/{id}'].delete;

    expect(operation?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'confirm',
          in: 'query',
          required: true,
          schema: { type: 'boolean' },
        }),
      ]),
    );
    expect(operation?.responses['400']).toEqual(
      expect.objectContaining({
        description: expect.stringContaining('CONFIRMATION_REQUIRED'),
      }),
    );
  });
});
