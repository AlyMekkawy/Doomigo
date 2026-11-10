import { Injectable } from '@nestjs/common';

import { IntervalJob } from '../../common/scheduling/interval-job';
import { HOLD_SWEEP_INTERVAL_MS } from '../../config/business.constants';
import { FlightBookingsService } from './flight-bookings.service';

// FLT-22, SCHEMA §5.2: releases expired seat holds every HOLD_SWEEP_INTERVAL_MS.
@Injectable()
export class FlightHoldsSweeper extends IntervalJob {
  constructor(private readonly flightBookingsService: FlightBookingsService) {
    super(HOLD_SWEEP_INTERVAL_MS);
  }

  protected async runOnce(): Promise<string | null> {
    const { expired } = await this.flightBookingsService.expireDueHolds();
    return expired > 0 ? `Expired ${expired} flight hold(s)` : null;
  }
}
