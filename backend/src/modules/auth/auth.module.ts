import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';

import { MailModule } from '../../common/mail/mail.module';
import { ACCESS_TOKEN_TTL_MINUTES } from '../../config/business.constants';
import { ReferenceDataModule } from '../reference-data/reference-data.module';
import { UsersModule } from '../users/users.module';
import { UsersController } from '../users/users.controller';
import { AuthSessionsService } from './auth-sessions.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmailVerificationService } from './email-verification.service';
import { PasswordResetService } from './password-reset.service';
import { EmailVerifiedGuard } from './guards/email-verified.guard';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from './guards/optional-jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { AuthSession, AuthSessionSchema } from './schemas/auth-session.schema';

@Module({
  imports: [
    UsersModule,
    // ACC-02: the verification link is emailed after registration.
    MailModule,
    // ACC-09 (UsersController): the display currency must be a supported currency (GEN-12).
    ReferenceDataModule,
    MongooseModule.forFeature([
      { name: AuthSession.name, schema: AuthSessionSchema },
    ]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
        signOptions: { expiresIn: ACCESS_TOKEN_TTL_MINUTES * 60 },
      }),
    }),
  ],
  // UsersController is registered here because its authenticated routes use
  // this module's session guard; user persistence remains owned by UsersModule.
  controllers: [AuthController, UsersController],
  providers: [
    AuthService,
    AuthSessionsService,
    EmailVerificationService,
    PasswordResetService,
    JwtAuthGuard,
    OptionalJwtAuthGuard,
    RolesGuard,
    EmailVerifiedGuard,
  ],
  // Other modules import AuthModule to protect routes (JwtAuthGuard + RolesGuard, plus
  // EmailVerifiedGuard on booking routes, ACC-02) and to delegate credential flows such
  // as admin password resets (AuthService).
  exports: [
    AuthService,
    JwtAuthGuard,
    OptionalJwtAuthGuard,
    RolesGuard,
    EmailVerifiedGuard,
    AuthSessionsService,
    JwtModule,
    UsersModule,
  ],
})
export class AuthModule {}
