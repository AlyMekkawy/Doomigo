import { Test, TestingModule } from '@nestjs/testing';

import { BookingStatus } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ProviderType } from '../users/users.enums';
import { AdminAnalyticsController } from './admin-analytics.controller';
import { AdministrationService } from './administration.service';

describe('AdminAnalyticsController (BON-01)', () => {
  let controller: AdminAnalyticsController;
  const administrationService = { getAnalytics: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminAnalyticsController],
      providers: [
        { provide: AdministrationService, useValue: administrationService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(AdminAnalyticsController);
  });

  it('delegates to AdministrationService.getAnalytics and returns the response', async () => {
    const expectedResponse = {
      period: { from: '2026-10-01', to: '2026-10-31' },
      summary: {
        totalBookings: 10,
        confirmedBookings: 8,
        cancelledBookings: 2,
        pendingBookings: 0,
        totalRevenue: { totalMinor: 250000, currency: 'USD' },
      },
      items: [
        {
          providerId: 'airline-1',
          providerName: 'Sky Air',
          providerType: ProviderType.AIRLINE,
          totalBookings: 10,
          confirmedBookings: 8,
          cancelledBookings: 2,
          pendingBookings: 0,
          revenue: { totalMinor: 250000, currency: 'USD' },
        },
      ],
      page: 1,
      limit: 10,
      total: 1,
    };
    administrationService.getAnalytics.mockResolvedValue(expectedResponse);

    const query = {
      page: 1,
      limit: 10,
      type: ProviderType.AIRLINE,
      status: BookingStatus.CONFIRMED,
      from: '2026-10-01',
      to: '2026-10-31',
      providerId: 'airline-1',
    };

    await expect(controller.getAnalytics(query)).resolves.toBe(expectedResponse);
    expect(administrationService.getAnalytics).toHaveBeenCalledWith(query);
  });
});
