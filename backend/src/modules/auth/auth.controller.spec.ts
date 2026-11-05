import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { UsersService } from '../users/users.service';
import { ACCESS_COOKIE_OPTIONS, REFRESH_COOKIE_OPTIONS } from './auth.cookies';
import { sessionExpired } from './auth.errors';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

describe('AuthController', () => {
  let controller: AuthController;
  const authService = {
    register: jest.fn(),
    login: jest.fn(),
    refresh: jest.fn(),
    logout: jest.fn(),
  };
  const usersService = { findForAuth: jest.fn() };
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
      expect.objectContaining({ path: '/api/auth', httpOnly: true, secure: true }),
    );
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: UsersService, useValue: usersService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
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
    authService.login.mockResolvedValue({ user, tokens });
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
      path: '/api/auth',
      maxAge: 30 * 60_000,
    });
  });

  it('refresh passes the refresh cookie and sets the rotated cookies', async () => {
    authService.refresh.mockResolvedValue({ user, tokens });
    const res = response();

    const body = await controller.refresh(
      request({ refresh_token: 'old-refresh' }) as never,
      res as never,
    );

    expect(body).toEqual(user);
    expect(authService.refresh).toHaveBeenCalledWith('old-refresh');
    expect(res.cookie).toHaveBeenCalledWith('refresh_token', 'refresh-raw', REFRESH_COOKIE_OPTIONS);
  });

  it('refresh clears the cookies when the session is gone', async () => {
    authService.refresh.mockRejectedValue(sessionExpired());
    const res = response();

    await expect(controller.refresh(request() as never, res as never)).rejects.toThrow();
    expectCleared(res);
    expect(res.cookie).not.toHaveBeenCalled();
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
    ).resolves.toEqual({ id: id.toString(), name: 'Jane', email: 'jane@example.com', role: 'ADMIN' });
  });
});
