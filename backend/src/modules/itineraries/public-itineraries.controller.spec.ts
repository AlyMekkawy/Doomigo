import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { Role } from '../../common/enums/shared.enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import { PublicItinerariesController } from './public-itineraries.controller';
import { ItineraryBudgetService } from './itinerary-budget.service';
import { PublicItinerariesService } from './public-itineraries.service';

describe('PublicItinerariesController', () => {
  let controller: PublicItinerariesController;
  const publicItinerariesService = {
    search: jest.fn(),
    getPublic: jest.fn(),
    clone: jest.fn(),
  };
  const budgetService = { summarizePublic: jest.fn() };
  const user = { id: 'user-id', role: Role.TRAVELER, sessionId: 'session-id' };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicItinerariesController],
      providers: [
        {
          provide: PublicItinerariesService,
          useValue: publicItinerariesService,
        },
        { provide: ItineraryBudgetService, useValue: budgetService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(OptionalJwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(PublicItinerariesController);
  });

  it('delegates the search with the query (ITN-20, ITN-21)', async () => {
    const page = { items: [], page: 1, limit: 10, total: 0 };
    publicItinerariesService.search.mockResolvedValue(page);
    const query = { page: 1, limit: 10, q: 'cairo', minDays: 2 };

    await expect(controller.search(query)).resolves.toBe(page);
    expect(publicItinerariesService.search).toHaveBeenCalledWith(query);
  });

  it("converts a public itinerary's budget for the viewer, after the visibility check (ITN-18)", async () => {
    const detail = { id: 'itinerary-id' };
    publicItinerariesService.getPublic.mockResolvedValue(detail);
    budgetService.summarizePublic.mockResolvedValue({ totalMinor: 5 });

    await expect(controller.getPublicBudget('itinerary-id', {}, user)).resolves.toEqual({ totalMinor: 5 });
    expect(publicItinerariesService.getPublic).toHaveBeenCalledWith('itinerary-id', user);
    expect(budgetService.summarizePublic).toHaveBeenCalledWith(detail, 'user-id', undefined);
  });

  it('opens a public itinerary (ITN-21)', async () => {
    const detail = { id: 'itinerary-id' };
    publicItinerariesService.getPublic.mockResolvedValue(detail);

    await expect(controller.getPublic('itinerary-id')).resolves.toBe(detail);
    expect(publicItinerariesService.getPublic).toHaveBeenCalledWith(
      'itinerary-id',
      undefined,
    );
  });

  it('clones for the signed-in user (ITN-21)', async () => {
    const detail = { id: 'clone-id' };
    publicItinerariesService.clone.mockResolvedValue(detail);

    await expect(controller.clone('itinerary-id', user)).resolves.toBe(detail);
    expect(publicItinerariesService.clone).toHaveBeenCalledWith(
      'user-id',
      'itinerary-id',
    );
  });

  it('has no class-level guard, so guests can search and view', () => {
    const proto = PublicItinerariesController.prototype;
    expect(
      Reflect.getMetadata(GUARDS_METADATA, PublicItinerariesController),
    ).toBeUndefined();
    expect(Reflect.getMetadata(GUARDS_METADATA, proto.search)).toBeUndefined();
    expect(Reflect.getMetadata(GUARDS_METADATA, proto.getPublic)).toEqual([
      OptionalJwtAuthGuard,
    ]);
  });

  it('requires a traveler login to clone (ACC-04: staff accounts plan nothing)', () => {
    const handler = PublicItinerariesController.prototype.clone;
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
      JwtAuthGuard,
      RolesGuard,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([Role.TRAVELER]);
  });
});
