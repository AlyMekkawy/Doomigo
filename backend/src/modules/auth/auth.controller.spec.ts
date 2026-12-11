import {
  BadRequestException,
  HttpException,
  HttpStatus,
  RequestMethod,
  UnauthorizedException,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { UsersService } from '../users/users.service';
import {
  ACCESS_COOKIE_OPTIONS,
  PASSWORD_CHANGE_COOKIE_OPTIONS,
  REFRESH_COOKIE_OPTIONS,
} from './auth.cookies';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmailVerificationService } from './email-verification.service';
import { PasswordResetService } from './password-reset.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from './guards/optional-jwt-auth.guard';

describe('AuthController', () => {
  let controller: AuthController;
  const authService = {
    register: jest.fn(),
    login: jest.fn(),
    completePasswordReset: jest.fn(),
    changePassword: jest.fn(),
    logout: jest.fn(),
  };
  const usersService = { findForAuth: jest.fn() };
  const emailVerification = { verify: jest.fn(), resend: jest.fn() };
  const passwordReset = { request: jest.fn(), reset: jest.fn() };
  const tokens = { accessToken: 'access-jwt', refreshToken: 'refresh-raw' };
  const user = { id: '1', name: 'Jane', email: 'jane@example.com', role: 'TRAVELER' };
  const response = () => ({ cookie: jest.fn(), clearCookie: jest.fn() });
  const request = (cookies: Record<string, string> = {}) => ({ cookies });

  const expectCleared = (res: ReturnType<typeof response>) => {
    expect(res.clearCookie).toHaveBeenCalledWith(
      'access_token',
      expect.objectContaining({ path: '/', httpOnly: true, secure: true }),
    );
    expect(res.clearCookie).toHaveBeenCalledWith(
      'refresh_token',
      expect.objectContaining({ path: '/', httpOnly: true, secure: true }),
    );
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: UsersService, useValue: usersService },
        { provide: EmailVerificationService, useValue: emailVerification },
        { provide: PasswordResetService, useValue: passwordReset },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(OptionalJwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('delegates registration to AuthService', async () => {
    const dto = {
      name: 'Jane',
      email: 'jane@example.com',
      password: 'secret123',
      acceptedTerms: true,
    };
    authService.register.mockResolvedValue({ id: '1' });

    await expect(controller.register(dto)).resolves.toEqual({ id: '1' });
    expect(authService.register).toHaveBeenCalledWith(dto);
  });

  it('login puts both tokens only in httpOnly cookies, never in the body', async () => {
    authService.login.mockResolvedValue({ kind: 'SESSION', user, tokens });
    const res = response();

    const body = await controller.login(
      { email: user.email, password: 'secret123' },
      res as never,
    );

    expect(body).toEqual(user);
    expect(res.cookie).toHaveBeenCalledWith('access_token', 'access-jwt', ACCESS_COOKIE_OPTIONS);
    expect(res.cookie).toHaveBeenCalledWith('refresh_token', 'refresh-raw', REFRESH_COOKIE_OPTIONS);
    expect(ACCESS_COOKIE_OPTIONS).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 15 * 60_000,
    });
    expect(REFRESH_COOKIE_OPTIONS).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/',
      maxAge: 30 * 60_000,
    });
  });

  it('login with a temporary password sets only the change cookie and answers 403', async () => {
    authService.login.mockResolvedValue({
      kind: 'PASSWORD_CHANGE_REQUIRED',
      changeToken: 'change-jwt',
    });
    const res = response();

    const error = await controller
      .login({ email: user.email, password: 'TempPass2345' }, res as never)
      .catch((e) => e);

    expect(error.getStatus()).toBe(403);
    expect(error.getResponse()).toEqual(
      expect.objectContaining({ code: 'PASSWORD_CHANGE_REQUIRED' }),
    );
    expect(res.cookie).toHaveBeenCalledTimes(1);
    expect(res.cookie).toHaveBeenCalledWith(
      'password_change_token',
      'change-jwt',
      PASSWORD_CHANGE_COOKIE_OPTIONS,
    );
    expect(PASSWORD_CHANGE_COOKIE_OPTIONS).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/api/auth/reset-password',
      maxAge: 10 * 60_000,
    });
  });

  it('reset-password consumes the change cookie and starts a session', async () => {
    authService.completePasswordReset.mockResolvedValue({ user, tokens });
    const res = response();

    const body = await controller.resetPassword(
      { newPassword: 'brandnew42' },
      request({ password_change_token: 'change-jwt' }) as never,
      res as never,
    );

    expect(body).toEqual(user);
    expect(authService.completePasswordReset).toHaveBeenCalledWith('change-jwt', 'brandnew42');
    expect(res.clearCookie).toHaveBeenCalledWith(
      'password_change_token',
      expect.objectContaining({ path: '/api/auth/reset-password' }),
    );
    expect(res.cookie).toHaveBeenCalledWith('access_token', 'access-jwt', ACCESS_COOKIE_OPTIONS);
    expect(res.cookie).toHaveBeenCalledWith('refresh_token', 'refresh-raw', REFRESH_COOKIE_OPTIONS);
  });

  it('logout revokes using both cookies and always clears them', async () => {
    authService.logout.mockResolvedValue(undefined);
    const res = response();

    await controller.logout(
      request({ refresh_token: 'r', access_token: 'a' }) as never,
      res as never,
    );

    expect(authService.logout).toHaveBeenCalledWith('r', 'a');
    expectCleared(res);
  });

  it('me returns the current user profile', async () => {
    const id = new Types.ObjectId();
    usersService.findForAuth.mockResolvedValue({
      _id: id,
      name: 'Jane',
      email: 'jane@example.com',
      role: 'ADMIN',
    });

    await expect(
      controller.me({ id: id.toString(), role: 'ADMIN' as never, sessionId: 's' }),
    ).resolves.toEqual({
      id: id.toString(),
      name: 'Jane',
      email: 'jane@example.com',
      role: 'ADMIN',
      emailVerified: false,
      provider: null,
    });
  });

  it('me reports a verified email (ACC-02)', async () => {
    const id = new Types.ObjectId();
    usersService.findForAuth.mockResolvedValue({
      _id: id,
      name: 'Jane',
      email: 'jane@example.com',
      role: 'TRAVELER',
      emailVerifiedAt: new Date(),
    });

    await expect(
      controller.me({ id: id.toString(), role: 'TRAVELER' as never, sessionId: 's' }),
    ).resolves.toEqual(expect.objectContaining({ emailVerified: true }));
  });

  it('forgot-password always gives the same answer (ACC-07)', async () => {
    passwordReset.request.mockResolvedValue(undefined);

    await expect(
      controller.forgotPassword({ email: 'jane@example.com' }),
    ).resolves.toEqual({
      message:
        'If an account exists for that email, a password reset link has been sent.',
    });
    expect(passwordReset.request).toHaveBeenCalledWith('jane@example.com');
  });

  it('password-reset sets the new password, starts no session and clears the cookies (ACC-07)', async () => {
    passwordReset.reset.mockResolvedValue(undefined);
    const res = response();

    const body = await controller.completePasswordResetByEmail(
      { token: 'tok', newPassword: 'brandnew42' },
      res as never,
    );

    expect(passwordReset.reset).toHaveBeenCalledWith('tok', 'brandnew42');
    expect(body.message).toMatch(/log in/i);
    expect(res.cookie).not.toHaveBeenCalled();
    expectCleared(res);
  });

  it('verify-email passes the token to EmailVerificationService (ACC-02)', async () => {
    emailVerification.verify.mockResolvedValue(undefined);

    await expect(controller.verifyEmail({ token: 'abc_DEF-123' })).resolves.toBeUndefined();
    expect(emailVerification.verify).toHaveBeenCalledWith('abc_DEF-123');
  });

  // Project Description §8.1: GET /api/auth/verify-email, the same operation as the POST.
  it('GET verify-email is the same call as the POST, public and 204 (ACC-02)', async () => {
    emailVerification.verify.mockResolvedValue(undefined);

    await expect(
      controller.verifyEmailByLink({ token: 'abc_DEF-123' }),
    ).resolves.toBeUndefined();
    expect(emailVerification.verify).toHaveBeenCalledWith('abc_DEF-123');
    const handler = (name: 'verifyEmail' | 'verifyEmailByLink') =>
      Object.getOwnPropertyDescriptor(AuthController.prototype, name)!
        .value as object;
    expect(Reflect.getMetadata(GUARDS_METADATA, handler('verifyEmailByLink'))).toBeUndefined();
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler('verifyEmailByLink'))).toBe(
      Reflect.getMetadata(HTTP_CODE_METADATA, handler('verifyEmail')),
    );
    expect(Reflect.getMetadata(METHOD_METADATA, handler('verifyEmailByLink'))).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, handler('verifyEmailByLink'))).toBe(
      'verify-email',
    );
  });

  it('verify-email/resend sends a new link for the logged-in user (ACC-02)', async () => {
    emailVerification.resend.mockResolvedValue(undefined);

    await controller.resendVerification({}, { id: 'u1', role: 'TRAVELER' as never, sessionId: 's' });
    expect(emailVerification.resend).toHaveBeenCalledWith('u1');
  });

  describe('changePassword (ACC-08)', () => {
    const current = { id: '1', role: 'TRAVELER' as never, sessionId: 'sid-1' };
    const dto = { currentPassword: 'secret123', newPassword: 'brandnew42' };

    it('sets only the new access cookie on success', async () => {
      authService.changePassword.mockResolvedValue({ accessToken: 'new-access' });
      const res = response();

      await controller.changePassword(dto, current, res as never);

      expect(authService.changePassword).toHaveBeenCalledWith(current, dto);
      expect(res.cookie).toHaveBeenCalledTimes(1);
      expect(res.cookie).toHaveBeenCalledWith('access_token', 'new-access', ACCESS_COOKIE_OPTIONS);
      expect(res.clearCookie).not.toHaveBeenCalled();
    });

    it.each([
      ['a lock', new HttpException('locked', HttpStatus.LOCKED)],
      ['a lost session', new UnauthorizedException()],
    ])('clears the session cookies on %s', async (_l, error) => {
      authService.changePassword.mockRejectedValue(error);
      const res = response();

      await expect(controller.changePassword(dto, current, res as never)).rejects.toBe(error);
      expectCleared(res);
    });

    it('keeps the session on a field error', async () => {
      const error = new BadRequestException();
      authService.changePassword.mockRejectedValue(error);
      const res = response();

      await expect(controller.changePassword(dto, current, res as never)).rejects.toBe(error);
      expect(res.clearCookie).not.toHaveBeenCalled();
    });
  });
});
