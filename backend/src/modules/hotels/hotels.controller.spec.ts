import { Test, TestingModule } from '@nestjs/testing';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateHotelDto } from './dto/create-hotel.dto';
import { HotelsController } from './hotels.controller';
import { HotelsService } from './hotels.service';

describe('HotelsController', () => {
  let controller: HotelsController;
  const hotelsService = { create: jest.fn() };
  const dto = { name: 'Nile Palace' } as CreateHotelDto;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HotelsController],
      providers: [{ provide: HotelsService, useValue: hotelsService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<HotelsController>(HotelsController);
  });

  it('delegates creation to the service and returns its result (HTL-01)', async () => {
    const hotel = { id: 'hotel-id' };
    const photos = [{ buffer: Buffer.from('photo') }];
    hotelsService.create.mockResolvedValue(hotel);

    await expect(controller.create(dto, photos)).resolves.toBe(hotel);
    expect(hotelsService.create).toHaveBeenCalledWith(dto, photos);
  });

  it('passes an empty list when no photos are uploaded', async () => {
    hotelsService.create.mockResolvedValue({});

    await controller.create(dto);

    expect(hotelsService.create).toHaveBeenCalledWith(dto, []);
  });
});
