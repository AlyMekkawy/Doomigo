import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Controller, Post, UploadedFile } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { configureApp } from '../src/app.setup';
import { ImageUpload } from '../src/common/media/image-upload.decorator';
import { ImageUploadService } from '../src/common/media/image-upload.service';
import { MediaModule } from '../src/common/media/media.module';
import { MAX_IMAGE_BYTES } from '../src/config/business.constants';

// Test-only route: no feature upload route exists yet (BLG-10, ITN-12, HTL-01, FLT-01).
@Controller('test-uploads')
class TestUploadController {
  constructor(private readonly imageUploadService: ImageUploadService) {}

  @Post()
  @ImageUpload()
  upload(@UploadedFile() file?: Express.Multer.File) {
    return this.imageUploadService.processUpload(file, 0);
  }
}

const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (size: number) => {
  const buffer = Buffer.alloc(size);
  Buffer.from(PNG_HEADER).copy(buffer);
  return buffer;
};

// GEN-08: uploads through @ImageUpload() return the project error format.
describe('@ImageUpload() (GEN-08)', () => {
  let uploadDir: string;
  let app: NestExpressApplication;

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'doomigo-upload-e2e-'));
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ UPLOAD_DIR: uploadDir })],
        }),
        MediaModule,
      ],
      controllers: [TestUploadController],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await rm(uploadDir, { recursive: true, force: true });
  });

  const upload = () => request(app.getHttpServer()).post('/api/test-uploads');

  it('stores a valid PNG and serves it at the returned URL', async () => {
    const res = await upload()
      .attach('file', png(100), 'photo.png')
      .expect(201);

    expect(res.body).toMatchObject({
      mimeType: 'image/png',
      sizeBytes: 100,
      url: expect.stringMatching(/^\/uploads\/[0-9a-f-]{36}\.png$/),
    });
    await request(app.getHttpServer()).get(res.body.url).expect(200);
  });

  it('rejects a file over 5 MB with 413 FILE_TOO_LARGE', async () => {
    const res = await upload()
      .attach('file', png(MAX_IMAGE_BYTES + 1), 'big.png')
      .expect(413);

    expect(res.body).toEqual({
      statusCode: 413,
      code: 'FILE_TOO_LARGE',
      message: 'Images must be at most 5 MB',
    });
  });

  it('rejects a file sent in the wrong field with 400 VALIDATION_FAILED', async () => {
    const res = await upload()
      .attach('image', png(100), 'photo.png')
      .expect(400);

    expect(res.body).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: { file: ['Send exactly one image in the form field "file"'] },
    });
  });

  it('rejects two files with 400 VALIDATION_FAILED', async () => {
    const res = await upload()
      .attach('file', png(100), 'one.png')
      .attach('file', png(100), 'two.png')
      .expect(400);

    expect(res.body).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: { file: ['Upload one image at a time'] },
    });
  });

  it('rejects a request without a file with 400 VALIDATION_FAILED', async () => {
    const res = await upload().field('caption', 'no file').expect(400);

    expect(res.body).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: { file: ['An image file is required'] },
    });
  });
});
