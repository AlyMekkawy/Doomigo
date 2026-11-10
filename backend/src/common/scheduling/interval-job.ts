import {
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';

// A background job run every `intervalMs` on a plain timer (no scheduler dependency), used by
// the booking sweeps (FLT-22, GEN-11). A run still in progress is never overlapped by the next
// one, a failing run is logged and retried on the next tick, and the timer never keeps the
// process (or a test run) alive.
export abstract class IntervalJob
  implements OnApplicationBootstrap, OnModuleDestroy
{
  protected readonly logger = new Logger(this.constructor.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  protected constructor(private readonly intervalMs: number) {}

  // One run of the job; returns a line to log, or null to stay quiet.
  protected abstract runOnce(): Promise<string | null>;

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.run(), this.intervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const summary = await this.runOnce();
      if (summary) this.logger.log(summary);
    } catch (error) {
      this.logger.error(
        `${this.constructor.name} failed`,
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.running = false;
    }
  }
}
