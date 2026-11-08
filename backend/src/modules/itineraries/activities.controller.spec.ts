import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ActivitiesController } from './activities.controller';
import { ItinerariesService } from './itineraries.service';

describe('ActivitiesController', () => {
  let controller: ActivitiesController;
  const itinerariesService = {
    updateActivity: jest.fn(),
    removeActivity: jest.fn(),
    addActivityImage: jest.fn(),
    removeActivityImage: jest.fn(),
  };
  const user = { id: 'user-id', role: Role.TRAVELER, sessionId: 'session-id' };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ActivitiesController],
      providers: [{ provide: ItinerariesService, useValue: itinerariesService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(ActivitiesController);
  });

  it('edits an activity for the signed-in user (ITN-10)', async () => {
    const detail = { id: 'itinerary-id' };
    itinerariesService.updateActivity.mockResolvedValue(detail);

    await expect(controller.update('activity-id', { title: 'New' }, user)).resolves.toBe(detail);
    expect(itinerariesService.updateActivity).toHaveBeenCalledWith('user-id', 'activity-id', {
      title: 'New',
    });
  });

  it('rejects an edit with no fields', () => {
    expect(() => controller.update('activity-id', {}, user)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'VALIDATION_FAILED',
          details: { body: expect.any(Array) },
        }),
      }),
    );
    expect(itinerariesService.updateActivity).not.toHaveBeenCalled();
  });

  it('deletes an activity for the signed-in user (ITN-10)', async () => {
    const detail = { id: 'itinerary-id' };
    itinerariesService.removeActivity.mockResolvedValue(detail);

    await expect(controller.remove('activity-id', user)).resolves.toBe(detail);
    expect(itinerariesService.removeActivity).toHaveBeenCalledWith('user-id', 'activity-id');
  });

  it('uploads an image to an activity for the signed-in user (ITN-12)', async () => {
    const detail = { id: 'itinerary-id' };
    const file = { buffer: Buffer.from('png') } as Express.Multer.File;
    itinerariesService.addActivityImage.mockResolvedValue(detail);

    await expect(controller.addImage('activity-id', user, file)).resolves.toBe(detail);
    expect(itinerariesService.addActivityImage).toHaveBeenCalledWith('user-id', 'activity-id', file);
  });

  it('passes a missing file through so the shared check can reject it', async () => {
    itinerariesService.addActivityImage.mockResolvedValue({});

    await controller.addImage('activity-id', user);

    expect(itinerariesService.addActivityImage).toHaveBeenCalledWith('user-id', 'activity-id', undefined);
  });

  it('removes an image from an activity for the signed-in user (ITN-12)', async () => {
    const detail = { id: 'itinerary-id' };
    itinerariesService.removeActivityImage.mockResolvedValue(detail);

    await expect(controller.removeImage('activity-id', 'image-id', user)).resolves.toBe(detail);
    expect(itinerariesService.removeActivityImage).toHaveBeenCalledWith(
      'user-id',
      'activity-id',
      'image-id',
    );
  });
});
