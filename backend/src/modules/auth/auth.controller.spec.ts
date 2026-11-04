import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController', () => {
  let controller: AuthController;
  const authService = { register: jest.fn() };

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
});
