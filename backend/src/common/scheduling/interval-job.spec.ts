import { IntervalJob } from './interval-job';

class TestJob extends IntervalJob {
  readonly runOnceMock = jest.fn<Promise<string | null>, []>();

  constructor() {
    super(1000);
  }

  protected runOnce(): Promise<string | null> {
    return this.runOnceMock();
  }
}

describe('IntervalJob', () => {
  let job: TestJob;
  let logSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    job = new TestJob();
    logSpy = jest
      .spyOn(job['logger'], 'log')
      .mockImplementation(() => undefined);
    errorSpy = jest
      .spyOn(job['logger'], 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    job.onModuleDestroy();
    jest.useRealTimers();
  });

  it('runs on every tick once the app has started, and stops on shutdown', async () => {
    job.runOnceMock.mockResolvedValue(null);
    job.onApplicationBootstrap();

    await jest.advanceTimersByTimeAsync(3000);
    expect(job.runOnceMock).toHaveBeenCalledTimes(3);

    job.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(3000);
    expect(job.runOnceMock).toHaveBeenCalledTimes(3);
  });

  it('never overlaps a run that is still in progress', async () => {
    let finish!: () => void;
    job.runOnceMock.mockImplementation(
      () => new Promise((resolve) => (finish = () => resolve(null))),
    );

    const first = job.run();
    await job.run();
    expect(job.runOnceMock).toHaveBeenCalledTimes(1);

    finish();
    await first;
    job.runOnceMock.mockResolvedValue(null);
    await job.run();
    expect(job.runOnceMock).toHaveBeenCalledTimes(2);
  });

  it('logs a summary, and logs a failure without throwing', async () => {
    job.runOnceMock.mockResolvedValueOnce('did 2 things');
    await job.run();
    expect(logSpy).toHaveBeenCalledWith('did 2 things');

    job.runOnceMock.mockRejectedValueOnce(new Error('db down'));
    await expect(job.run()).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalled();

    job.runOnceMock.mockResolvedValueOnce(null);
    await job.run();
    expect(job.runOnceMock).toHaveBeenCalledTimes(3);
  });
});
