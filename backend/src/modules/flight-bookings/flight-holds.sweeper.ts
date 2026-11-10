import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';

import { HOLD_SWEEP_INTERVAL_MS } from '../../config/business.constants';
import { FlightBookingsService } from './flight-bookings.service';

// FLT-22, SCHEMA §5.2: releases expired seat holds every HOLD_SWEEP_INTERVAL_MS. A plain timer
// (no scheduler dependency); a run still in progress is never overlapped by the next one.
@Injectable()
export class FlightHoldsSweeper
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(FlightHoldsSweeper.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly flightBookingsService: FlightBookingsService) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.sweep(), HOLD_SWEEP_INTERVAL_MS);
    // The timer alone must not keep the process (or a test run) alive.
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async sweep(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const { expired } = await this.flightBookingsService.expireDueHolds();
      if (expired > 0) this.logger.log(`Expired ${expired} flight hold(s)`);
    } catch (error) {
      this.logger.error(
        'Flight hold sweep failed',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.running = false;
    }
  }
}
