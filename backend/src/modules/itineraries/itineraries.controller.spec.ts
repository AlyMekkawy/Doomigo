import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ItinerariesController } from './itineraries.controller';
import { ItinerariesService } from './itineraries.service';

describe('ItinerariesController', () => {
  let controller: ItinerariesController;
  const itinerariesService = {
    create: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    listMine: jest.fn(),
    getById: jest.fn(),
  };
  const user = { id: 'user-id', role: Role.TRAVELER, sessionId: 'session-id' };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ItinerariesController],
      providers: [{ provide: ItinerariesService, useValue: itinerariesService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(ItinerariesController);
  });

  it('creates for the signed-in user (ITN-01)', async () => {
    const dto = { title: 'Trip', countryIds: ['EG'], startDate: '2026-12-01' };
    const itinerary = { id: 'itinerary-id' };
    itinerariesService.create.mockResolvedValue(itinerary);

    await expect(controller.create(dto, user)).resolves.toBe(itinerary);
    expect(itinerariesService.create).toHaveBeenCalledWith('user-id', dto);
  });

  it('edits for the signed-in user (ITN-01)', async () => {
    const itinerary = { id: 'itinerary-id' };
    itinerariesService.update.mockResolvedValue(itinerary);

    await expect(controller.update('itinerary-id', { title: 'New' }, user)).resolves.toBe(itinerary);
    expect(itinerariesService.update).toHaveBeenCalledWith('user-id', 'itinerary-id', { title: 'New' });
  });

  it('rejects an edit with no fields', () => {
    expect(() => controller.update('itinerary-id', {}, user)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'VALIDATION_FAILED', details: { body: expect.any(Array) } }),
      }),
    );
    expect(itinerariesService.update).not.toHaveBeenCalled();
  });

  it('deletes for the signed-in user (ITN-01)', async () => {
    itinerariesService.remove.mockResolvedValue(undefined);

    await controller.remove('itinerary-id', user);

    expect(itinerariesService.remove).toHaveBeenCalledWith('user-id', 'itinerary-id');
  });

  it("lists the signed-in user's itineraries (ITN-03)", async () => {
    const page = { items: [], page: 2, limit: 5, total: 0 };
    itinerariesService.listMine.mockResolvedValue(page);

    await expect(controller.list({ page: 2, limit: 5 }, user)).resolves.toBe(page);
    expect(itinerariesService.listMine).toHaveBeenCalledWith('user-id', { page: 2, limit: 5 });
  });

  it('opens one itinerary for the signed-in user (ITN-03)', async () => {
    const detail = { id: 'itinerary-id' };
    itinerariesService.getById.mockResolvedValue(detail);

    await expect(controller.getById('itinerary-id', user)).resolves.toBe(detail);
    expect(itinerariesService.getById).toHaveBeenCalledWith('user-id', 'itinerary-id');
  });
});
