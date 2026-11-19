import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { setupSwagger } from './swagger';

async function bootstrap() {
  // PAY-01: rawBody keeps the exact request bytes, which the Stripe webhook signature check needs.
  // JSON parsing is unchanged.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });

  const config = app.get(ConfigService);

  configureApp(app);

  app.enableShutdownHooks();

  // The API documentation, at /api/docs (src/swagger.ts).
  setupSwagger(app);

  const port = config.get<number>('PORT', 3000);
  await app.listen(port);
}

void bootstrap();
