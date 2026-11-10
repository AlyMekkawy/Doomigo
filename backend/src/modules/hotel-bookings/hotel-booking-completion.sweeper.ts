import { Injectable } from '@nestjs/common';

import { IntervalJob } from '../../common/scheduling/interval-job';
import { BOOKING_COMPLETION_SWEEP_INTERVAL_MS } from '../../config/business.constants';
import { HotelBookingsService } from './hotel-bookings.service';

// GEN-11, SCHEMA §7.1: Confirmed reservations become Completed once their check-out has passed.
@Injectable()
export class HotelBookingCompletionSweeper extends IntervalJob {
  constructor(private readonly hotelBookingsService: HotelBookingsService) {
    super(BOOKING_COMPLETION_SWEEP_INTERVAL_MS);
  }

  protected async runOnce(): Promise<string | null> {
    const { completed } =
      await this.hotelBookingsService.completeFinishedStays();
    return completed > 0 ? `Completed ${completed} hotel reservation(s)` : null;
  }
}
