import { Test, TestingModule } from '@nestjs/testing';

import { BookingStatus } from '../../common/enums/shared.enums';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AdminBookingsController } from './admin-bookings.controller';
import { AdminBookingType } from './administration.enums';
import { AdministrationService } from './administration.service';

describe('AdminBookingsController', () => {
  let controller: AdminBookingsController;
  const administrationService = { listBookings: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminBookingsController],
      providers: [{ provide: AdministrationService, useValue: administrationService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(AdminBookingsController);
  });

  it('lists bookings through AdministrationService and returns the page as is (ACC-17)', async () => {
    const page = { items: [], page: 1, limit: 20, total: 0 };
    administrationService.listBookings.mockResolvedValue(page);
    const query = {
      page: 1,
      limit: 20,
      type: AdminBookingType.HOTEL,
      status: BookingStatus.CONFIRMED,
      from: '2026-10-01',
      to: '2026-10-31',
    };

    await expect(controller.listBookings(query)).resolves.toBe(page);
    expect(administrationService.listBookings).toHaveBeenCalledWith(query);
  });
});
