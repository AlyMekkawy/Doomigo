import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateHotelDto } from './dto/create-hotel.dto';
import { HotelsController } from './hotels.controller';
import { HotelsService } from './hotels.service';

describe('HotelsController', () => {
  let controller: HotelsController;
  const hotelsService = {
    create: jest.fn(),
    updateHotel: jest.fn(),
  };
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

  it('edits the hotel as the signed-in moderator (HTL-01)', async () => {
    const hotel = { id: 'hotel-id' };
    const body = { name: 'Nile Grand' };
    const photos = [{ buffer: Buffer.from('photo') }];
    const moderator = { id: 'user-id', role: Role.HOTEL_MODERATOR, sessionId: 'session-id' };
    hotelsService.updateHotel.mockResolvedValue(hotel);

    await expect(controller.update('hotel-id', moderator, body, {}, photos)).resolves.toBe(hotel);
    expect(hotelsService.updateHotel).toHaveBeenCalledWith('hotel-id', 'user-id', body, photos);

    await controller.update('hotel-id', moderator, body, {});
    expect(hotelsService.updateHotel).toHaveBeenLastCalledWith('hotel-id', 'user-id', body, []);
  });

  describe('photo removal confirmation (GEN-03)', () => {
    const moderator = { id: 'user-id', role: Role.HOTEL_MODERATOR, sessionId: 'session-id' };
    const body = { removePhotoIds: ['665f1c2b9d3e4a0012345678'] };

    it.each([{}, { confirm: false }])(
      'refuses to remove photos without confirm=true (%j) and never calls the service',
      (confirmation) => {
        expect(() => controller.update('hotel-id', moderator, body, confirmation)).toThrow(
          expect.objectContaining({
            response: expect.objectContaining({ code: 'CONFIRMATION_REQUIRED' }),
          }),
        );
        expect(hotelsService.updateHotel).not.toHaveBeenCalled();
      },
    );

    it('removes photos when confirmed', async () => {
      hotelsService.updateHotel.mockResolvedValue({ id: 'hotel-id' });

      await controller.update('hotel-id', moderator, body, { confirm: true });

      expect(hotelsService.updateHotel).toHaveBeenCalledWith('hotel-id', 'user-id', body, []);
    });

    it('does not ask for confirmation when nothing is removed', async () => {
      hotelsService.updateHotel.mockResolvedValue({ id: 'hotel-id' });

      await controller.update('hotel-id', moderator, { removePhotoIds: [] }, {});

      expect(hotelsService.updateHotel).toHaveBeenCalled();
    });
  });
});
