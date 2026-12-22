import { Expose } from "class-transformer";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { producer, sentry, closers } = vi.hoisted(() => ({
  producer: { connect: vi.fn(), send: vi.fn(), disconnect: vi.fn() },
  sentry: { captureException: vi.fn() },
  closers: new Map<string, () => Promise<void>>(),
}));
vi.mock("app/sentry", () => ({ default: sentry }));
vi.mock("app/stream/kafka", () => ({ default: { producer: () => producer } }));
vi.mock("utils/shutdown", () => ({
  closeOnShutdown: (name: string, close: () => Promise<void>) =>
    closers.set(name, close),
}));

class Message {
  @Expose()
  text: string;
}

const unreachable = new Error("Connection error: connect ECONNREFUSED");

// the producer's state lives in its module: each test gets a fresh one
async function load() {
  vi.resetModules();
  const { connectProducer, Stream } = await import("app/stream");
  const { workerMetrics } = await import("packages/monitoring/worker-metrics");
  return {
    connectProducer,
    stream: new Stream("test.topic", Message),
    otherStream: new Stream("other.topic", Message),
    render: () => workerMetrics.render(),
    close: () => closers.get("kafka")!(),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  producer.connect.mockResolvedValue(undefined);
  producer.send.mockResolvedValue([]);
  producer.disconnect.mockResolvedValue(undefined);
});

describe("Stream", () => {
  it("sends the message's model to its topic", async () => {
    const { connectProducer, stream } = await load();
    connectProducer();

    stream.send({ text: "hi", secret: "not in the model" } as Message);
    await vi.advanceTimersByTimeAsync(0);

    expect(producer.send).toHaveBeenCalledWith({
      topic: "test.topic",
      messages: [{ value: '{"text":"hi"}' }],
    });
  });

  it("keeps a message sent while the producer connects", async () => {
    let connected: () => void;
    producer.connect.mockReturnValue(
      new Promise<void>((resolve) => (connected = resolve))
    );
    const { connectProducer, stream } = await load();
    connectProducer();

    stream.send({ text: "early" });
    await vi.advanceTimersByTimeAsync(0);
    const sentBefore = producer.send.mock.calls.length;
    connected();
    await vi.advanceTimersByTimeAsync(0);

    expect(sentBefore).toBe(0);
    expect(producer.send).toHaveBeenCalledOnce();
  });

  it("drops and counts what Kafka doesn't take, and reports the outage once", async () => {
    const { connectProducer, stream, render } = await load();
    connectProducer();
    producer.send.mockRejectedValue(unreachable);

    stream.send({ text: "one" });
    stream.send({ text: "two" });
    await vi.advanceTimersByTimeAsync(0);

    expect(await render()).toContain(
      'piper_stream_dropped_total{topic="test.topic"} 2'
    );
    expect(sentry.captureException).toHaveBeenCalledOnce();
  });

  it("reports the next outage again once a message of any topic went through", async () => {
    const { connectProducer, stream, otherStream } = await load();
    connectProducer();

    producer.send.mockRejectedValueOnce(unreachable);
    otherStream.send({ text: "lost" });
    await vi.advanceTimersByTimeAsync(0);
    stream.send({ text: "delivered" });
    await vi.advanceTimersByTimeAsync(0);
    producer.send.mockRejectedValueOnce(unreachable);
    stream.send({ text: "lost again" });
    await vi.advanceTimersByTimeAsync(0);

    expect(sentry.captureException).toHaveBeenCalledTimes(2);
  });

  it("drops a message that can't be serialized without failing the caller", async () => {
    const { connectProducer, stream, render } = await load();
    connectProducer();

    stream.send({ text: 1n as never });

    expect(await render()).toContain(
      'piper_stream_dropped_total{topic="test.topic"} 1'
    );
    expect(producer.send).not.toHaveBeenCalled();
  });
});

describe("the Kafka producer", () => {
  it("keeps connecting while Kafka is down and reports it once", async () => {
    producer.connect
      .mockRejectedValueOnce(unreachable)
      .mockRejectedValueOnce(unreachable);
    const { connectProducer } = await load();

    connectProducer();
    await vi.advanceTimersByTimeAsync(15_000);

    expect(producer.connect).toHaveBeenCalledTimes(3);
    expect(sentry.captureException).toHaveBeenCalledOnce();
  });

  it("sends pending messages before it disconnects on shutdown", async () => {
    let delivered: () => void;
    producer.send.mockReturnValue(
      new Promise<void>((resolve) => (delivered = resolve))
    );
    const { connectProducer, stream, close } = await load();
    connectProducer();
    stream.send({ text: "last" });

    const closed = close();
    await vi.advanceTimersByTimeAsync(1000);
    const disconnectedBefore = producer.disconnect.mock.calls.length;
    delivered();
    await closed;

    expect(disconnectedBefore).toBe(0);
    expect(producer.disconnect).toHaveBeenCalledOnce();
  });

  it("gives up on pending messages after 5 s", async () => {
    producer.send.mockReturnValue(new Promise(() => undefined));
    const { connectProducer, stream, close } = await load();
    connectProducer();
    stream.send({ text: "stuck" });
    const closed = vi.fn();

    void close().then(closed);
    await vi.advanceTimersByTimeAsync(4900);
    const closedBefore = closed.mock.calls.length;
    await vi.advanceTimersByTimeAsync(200);

    expect(closedBefore).toBe(0);
    expect(closed).toHaveBeenCalledOnce();
  });
});
