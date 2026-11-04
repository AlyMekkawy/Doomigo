import { Test, TestingModule } from '@nestjs/testing';
import { AUTH_COOKIE_OPTIONS, AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController', () => {
  let controller: AuthController;
  const authService = { register: jest.fn(), login: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();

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

  it('puts the token only in a secure httpOnly cookie, never in the body', async () => {
    const user = { id: '1', name: 'Jane', email: 'jane@example.com', role: 'TRAVELER' };
    authService.login.mockResolvedValue({ user, token: 'jwt-token' });
    const res = { cookie: jest.fn() };

    const body = await controller.login(
      { email: user.email, password: 'secret123' },
      res as never,
    );

    expect(body).toEqual(user);
    expect(res.cookie).toHaveBeenCalledWith('access_token', 'jwt-token', AUTH_COOKIE_OPTIONS);
    expect(AUTH_COOKIE_OPTIONS).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60_000,
    });
  });
});
