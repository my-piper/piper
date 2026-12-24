import { minutesToMilliseconds, secondsToMilliseconds } from "date-fns";
import { Expose } from "utils/transform";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { queues, workers, sentry, connection } = vi.hoisted(() => ({
  queues: [] as any[],
  workers: [] as any[],
  sentry: { captureException: vi.fn() },
  connection: { id: "connection" },
}));

vi.mock("bullmq", async () => {
  class DelayedError extends Error {}
  class Queue {
    add = vi.fn(async (name: string, data: object, opts: object) => ({
      name,
      data,
      opts,
    }));
    getJob = vi.fn();
    getJobState = vi.fn();
    getJobCounts = vi.fn();
    exportPrometheusMetrics = vi.fn();
    close = vi.fn(async () => {});
    constructor(
      public name: string,
      public options: object
    ) {
      queues.push(this);
    }
  }
  class Worker {
    handlers: Record<string, (...args: any[]) => Promise<void>> = {};
    closing = false;
    running = true;
    close = vi.fn(async () => {});
    isRunning = () => this.running;
    on = (event: string, handler: (...args: any[]) => Promise<void>) => {
      this.handlers[event] = handler;
    };
    constructor(
      public name: string,
      public processor: (job: object) => Promise<unknown>,
      public options: object
    ) {
      workers.push(this);
    }
  }
  return { DelayedError, Queue, Worker, MetricsTime: { ONE_HOUR: 3600000 } };
});
vi.mock("app/queue/redis", () => ({ default: connection }));
vi.mock("app/sentry", () => ({ default: sentry }));

import { DelayedError } from "bullmq";
import { JobsQueue } from "app/queue/classes";
import { UserError } from "types/errors";

class Payload {
  @Expose()
  id?: string;

  @Expose()
  count?: number;

  constructor(defs?: Partial<Payload>) {
    Object.assign(this, defs);
  }
}

beforeEach(() => {
  queues.length = 0;
  workers.length = 0;
});

describe("JobsQueue creation", () => {
  it("opens a queue with the default job options", () => {
    new JobsQueue("jobs", Payload);

    expect(queues[0].name).toBe("jobs");
    expect(queues[0].options).toEqual({
      connection,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: "fixed", delay: 5000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    });
  });

  it("merges given default job options over the defaults", () => {
    new JobsQueue("jobs", Payload, {
      defaultJobOptions: { attempts: 1, backoff: { type: "fixed", delay: 1 } },
    });

    expect(queues[0].options.defaultJobOptions).toEqual({
      attempts: 1,
      backoff: { type: "fixed", delay: 1 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    });
  });
});

describe("JobsQueue.plan", () => {
  it("adds a default job with the model as plain data and the default timeout", async () => {
    const queue = new JobsQueue("jobs", Payload);

    await queue.plan({ id: "a", count: 0 });

    expect(queues[0].add).toHaveBeenCalledWith(
      "default",
      { id: "a", count: 0 },
      { timeout: minutesToMilliseconds(5) }
    );
  });

  it("drops fields the model does not expose", async () => {
    const queue = new JobsQueue("jobs", Payload);

    await queue.plan({ id: "a", extra: 1 } as any);

    expect(queues[0].add.mock.calls[0][1]).toEqual({ id: "a" });
  });

  it("plans an empty job without data", async () => {
    const queue = new JobsQueue("jobs", Payload);

    await queue.plan();

    expect(queues[0].add.mock.calls[0][1]).toEqual({});
  });

  it("merges job options over the queue timeout", async () => {
    const queue = new JobsQueue("jobs", Payload, { timeout: 1000 });

    await queue.plan({ id: "a" }, { delay: 500, attempts: 2 });

    expect(queues[0].add.mock.calls[0][2]).toEqual({
      timeout: 1000,
      delay: 500,
      attempts: 2,
    });
  });

  it("lets a job override the timeout", async () => {
    const queue = new JobsQueue("jobs", Payload);

    await queue.plan({ id: "a" }, { timeout: 7 } as any);

    expect(queues[0].add.mock.calls[0][2]).toEqual({ timeout: 7 });
  });

  it("returns the added job", async () => {
    const queue = new JobsQueue("jobs", Payload);

    const job = await queue.plan({ id: "a" });

    expect(job).toMatchObject({ name: "default", data: { id: "a" } });
  });
});

describe("JobsQueue reads", () => {
  it("looks up a job and its state", async () => {
    const queue = new JobsQueue("jobs", Payload);
    queues[0].getJob.mockResolvedValue({ id: "7" });
    queues[0].getJobState.mockResolvedValue("delayed");

    const job = await queue.getJob("7");
    const state = await queue.getJobState("7");

    expect([job, state]).toEqual([{ id: "7" }, "delayed"]);
    expect(queues[0].getJob).toHaveBeenCalledWith("7");
    expect(queues[0].getJobState).toHaveBeenCalledWith("7");
  });

  it("counts planned jobs as active, delayed and waiting", async () => {
    const queue = new JobsQueue("jobs", Payload);
    queues[0].getJobCounts.mockResolvedValue({
      active: 1,
      delayed: 2,
      waiting: 3,
      completed: 4,
      failed: 5,
      paused: 6,
    });

    const state = await queue.getState();

    expect(state).toEqual({
      active: 1,
      delayed: 2,
      waiting: 3,
      planned: 6,
      completed: 4,
      failed: 5,
    });
  });

  it("exports Prometheus metrics", async () => {
    const queue = new JobsQueue("jobs", Payload);
    queues[0].exportPrometheusMetrics.mockResolvedValue("# metrics");

    const metrics = await queue.metrics();

    expect(metrics).toBe("# metrics");
  });
});

describe("JobsQueue.process", () => {
  it("starts a worker with the default concurrency, limiter and connection", () => {
    const queue = new JobsQueue("jobs", Payload);

    queue.process(async () => {});

    expect(workers).toHaveLength(1);
    expect(workers[0].name).toBe("jobs");
    expect(workers[0].options).toEqual({
      connection,
      concurrency: 1,
      limiter: { max: 5, duration: secondsToMilliseconds(10) },
      metrics: { maxDataPoints: 3600000 },
    });
  });

  it("uses the concurrency and limiter of the queue options", () => {
    const queue = new JobsQueue("jobs", Payload, {
      concurrency: 4,
      limiter: { max: 9, duration: 100 },
    });

    queue.process(async () => {});

    expect(workers[0].options).toMatchObject({
      concurrency: 4,
      limiter: { max: 9, duration: 100 },
    });
  });

  it("hands the handler a model built from the job data and the job", async () => {
    const queue = new JobsQueue("jobs", Payload);
    const handler = vi.fn(async (..._args: unknown[]) => "done");
    const job = { id: "j1", data: { id: "a", count: 2, extra: 1 } };
    queue.process(handler);

    const result = await workers[0].processor(job);

    expect(result).toBe("done");
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0]).toBeInstanceOf(Payload);
    expect(handler.mock.calls[0][0]).toEqual({ id: "a", count: 2 });
    expect(handler.mock.calls[0][1]).toBe(job);
  });

  it("rethrows a handler failure", async () => {
    const queue = new JobsQueue("jobs", Payload);
    const failure = new Error("boom");
    queue.process(async () => {
      throw failure;
    });

    const run = workers[0].processor({ id: "j1", data: {} });

    await expect(run).rejects.toBe(failure);
  });

  it("rethrows a delayed error unchanged", async () => {
    const queue = new JobsQueue("jobs", Payload);
    const delayed = new DelayedError();
    queue.process(async () => {
      throw delayed;
    });

    const run = workers[0].processor({ id: "j1", data: {} });

    await expect(run).rejects.toBe(delayed);
  });

  it("reports a failed job to Sentry and the error handler with a model", async () => {
    const queue = new JobsQueue("jobs", Payload);
    const error = vi.fn(async (..._args: unknown[]) => {});
    const failure = new Error("boom");
    const job = {
      id: "j1",
      attemptsMade: 2,
      opts: { attempts: 5 },
      data: { id: "a", extra: 1 },
    };
    queue.process(async () => {}, error);

    await workers[0].handlers.failed(job, failure);

    expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(failure, {
      tags: { queue: "jobs" },
      extra: { job_id: "j1", attempt: 2, max_attempts: 5 },
    });
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toBeInstanceOf(Payload);
    expect(error.mock.calls[0][0]).toEqual({ id: "a" });
    expect(error.mock.calls[0][1]).toBe(failure);
    expect(error.mock.calls[0][2]).toBe(job);
  });

  it("reports a failed job to Sentry without an error handler", async () => {
    const queue = new JobsQueue("jobs", Payload);
    const failure = new Error("boom");
    queue.process(async () => {});

    const handled = workers[0].handlers.failed(
      { id: "j1", attemptsMade: 1, opts: {}, data: {} },
      failure
    );

    await expect(handled).resolves.toBeUndefined();
    expect(sentry.captureException).toHaveBeenCalledWith(
      failure,
      expect.any(Object)
    );
  });

  it("leaves a user error out of Sentry but passes it to the error handler", async () => {
    const queue = new JobsQueue("jobs", Payload);
    const error = vi.fn(async (..._args: unknown[]) => {});
    const failure = new UserError("blocked");
    queue.process(async () => {}, error);

    await workers[0].handlers.failed(
      { id: "j1", attemptsMade: 1, opts: {}, data: {} },
      failure
    );

    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("leaves reporting to the error handler of a queue that reports its own failures", async () => {
    const queue = new JobsQueue("jobs", Payload, { reportFailures: false });
    const error = vi.fn(async (..._args: unknown[]) => {});
    const failure = new Error("boom");
    queue.process(async () => {}, error);

    await workers[0].handlers.failed(
      { id: "j1", attemptsMade: 1, opts: {}, data: {} },
      failure
    );

    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("reports a delayed error as a failure too", async () => {
    const queue = new JobsQueue("jobs", Payload);
    const error = vi.fn(async (..._args: unknown[]) => {});
    const delayed = new DelayedError();
    queue.process(async () => {}, error);

    await workers[0].handlers.failed(
      { id: "j1", attemptsMade: 1, opts: {}, data: {} },
      delayed
    );

    expect(sentry.captureException).toHaveBeenCalledWith(
      delayed,
      expect.any(Object)
    );
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("starts one worker for every call", () => {
    const queue = new JobsQueue("jobs", Payload);

    queue.process(async () => {});
    queue.process(async () => {});

    expect(workers).toHaveLength(2);
  });
});

describe("JobsQueue.isRunning", () => {
  it("is false without workers", () => {
    const queue = new JobsQueue("jobs", Payload);

    expect(queue.isRunning()).toBe(false);
  });

  it.each([
    { running: true, closing: false, expected: true },
    { running: false, closing: false, expected: false },
    { running: true, closing: true, expected: false },
    { running: false, closing: true, expected: false },
  ])(
    "is $expected for a worker with running $running and closing $closing",
    ({ running, closing, expected }) => {
      const queue = new JobsQueue("jobs", Payload);
      queue.process(async () => {});
      workers[0].running = running;
      workers[0].closing = closing;

      const result = queue.isRunning();

      expect(result).toBe(expected);
    }
  );

  it("is false when any worker is not running", () => {
    const queue = new JobsQueue("jobs", Payload);
    queue.process(async () => {});
    queue.process(async () => {});
    workers[1].running = false;

    const result = queue.isRunning();

    expect(result).toBe(false);
  });
});

describe("JobsQueue.close", () => {
  it("closes every worker and the queue", async () => {
    const queue = new JobsQueue("jobs", Payload);
    queue.process(async () => {});
    queue.process(async () => {});

    await queue.close();

    expect(workers[0].close).toHaveBeenCalledTimes(1);
    expect(workers[1].close).toHaveBeenCalledTimes(1);
    expect(queues[0].close).toHaveBeenCalledTimes(1);
  });

  it("closes a queue without workers", async () => {
    const queue = new JobsQueue("jobs", Payload);

    await queue.close();

    expect(queues[0].close).toHaveBeenCalledTimes(1);
  });
});
