import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { BudgetEntriesController } from './budget-entries.controller';
import { ItinerariesService } from './itineraries.service';

describe('BudgetEntriesController', () => {
  let controller: BudgetEntriesController;
  const itinerariesService = {
    updateBudgetEntry: jest.fn(),
    removeBudgetEntry: jest.fn(),
  };
  const user = { id: 'user-id', role: Role.TRAVELER, sessionId: 'session-id' };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [BudgetEntriesController],
      providers: [{ provide: ItinerariesService, useValue: itinerariesService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(BudgetEntriesController);
  });

  it('edits a budget entry for the signed-in user (ITN-14)', async () => {
    const detail = { id: 'itinerary-id' };
    itinerariesService.updateBudgetEntry.mockResolvedValue(detail);

    await expect(controller.update('entry-id', { amountMinor: 500 }, user)).resolves.toBe(detail);
    expect(itinerariesService.updateBudgetEntry).toHaveBeenCalledWith('user-id', 'entry-id', {
      amountMinor: 500,
    });
  });

  it('rejects an edit with no fields', () => {
    expect(() => controller.update('entry-id', {}, user)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'VALIDATION_FAILED',
          details: { body: expect.any(Array) },
        }),
      }),
    );
    expect(itinerariesService.updateBudgetEntry).not.toHaveBeenCalled();
  });

  it('deletes a budget entry for the signed-in user (ITN-14)', async () => {
    const detail = { id: 'itinerary-id' };
    itinerariesService.removeBudgetEntry.mockResolvedValue(detail);

    await expect(controller.remove('entry-id', user)).resolves.toBe(detail);
    expect(itinerariesService.removeBudgetEntry).toHaveBeenCalledWith('user-id', 'entry-id');
  });
});
