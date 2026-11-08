import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

import { ACCESS_COOKIE_NAME } from './config/business.constants';

// GEN-14: the API's information architecture. Every route belongs to exactly one of
// these groups (@ApiTags) and has an @ApiOperation summary. Groups are listed in the
// order a user meets them. A module that adds its first route (flights, bookings,
// payments, itineraries, blog) adds its group here.
export const API_TAGS = [
  { name: 'auth', description: 'Sign up, log in and out, sessions and passwords' },
  { name: 'users', description: 'Your own profile and preferences' },
  { name: 'hotels', description: 'Hotel profiles, details, reviews and room availability' },
  { name: 'notifications', description: 'Your in-app notifications' },
  { name: 'admin', description: 'Administrator tools: accounts and bookings' },
  { name: 'health', description: 'Service status' },
] as const;

export const SWAGGER_PATH = 'api/docs';

export const createSwaggerDocument = (app: INestApplication): OpenAPIObject => {
  const builder = new DocumentBuilder()
    .setTitle('Doomigo API')
    .setDescription('Travel planning and booking platform')
    .setVersion('1.0')
    .addCookieAuth(ACCESS_COOKIE_NAME);
  for (const tag of API_TAGS) builder.addTag(tag.name, tag.description);

  return SwaggerModule.createDocument(app, builder.build());
};
