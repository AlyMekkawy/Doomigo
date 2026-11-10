import { Injectable } from '@nestjs/common';

import { IntervalJob } from '../../common/scheduling/interval-job';
import { BOOKING_COMPLETION_SWEEP_INTERVAL_MS } from '../../config/business.constants';
import { FlightBookingsService } from './flight-bookings.service';

// GEN-11: Confirmed flight bookings become Completed once their last segment has arrived.
@Injectable()
export class FlightBookingCompletionSweeper extends IntervalJob {
  constructor(private readonly flightBookingsService: FlightBookingsService) {
    super(BOOKING_COMPLETION_SWEEP_INTERVAL_MS);
  }

  protected async runOnce(): Promise<string | null> {
    const { completed } =
      await this.flightBookingsService.completeFinishedBookings();
    return completed > 0 ? `Completed ${completed} flight booking(s)` : null;
  }
}
