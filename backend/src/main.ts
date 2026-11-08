
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';

import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { SWAGGER_PATH, createSwaggerDocument } from './swagger.setup';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  const config = app.get(ConfigService);

  configureApp(app);

  app.enableShutdownHooks();

  // GEN-14: grouped, ordered API documentation (see swagger.setup.ts).
  SwaggerModule.setup(SWAGGER_PATH, app, createSwaggerDocument(app));

  const port = config.get<number>('PORT', 3000);
  await app.listen(port);
}

void bootstrap();
