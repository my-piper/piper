import { TestBed } from "@angular/core/testing";
import { LAUNCH_ROOM } from "src/consts/rooms";
import { LaunchEvents, NodeEvent } from "src/services/launch-events";
import { LiveService } from "src/services/live.service";
import { LAUNCH_ID, SOCKET_EVENTS, userPlain } from "../../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../../helpers/config";
import { provideSocketDouble, SocketDouble } from "../../helpers/socket";

/**
 * Node events arrive in the launch room as `{ launch, node }` under the
 * backend's event names (backend/jobs/process-node/process-node-handler.ts).
 */
describe("LaunchEvents from the socket", () => {
  let events: LaunchEvents;
  let socket: SocketDouble;

  beforeEach(() => {
    seedAuthorization(userPlain("owner"));
    TestBed.configureTestingModule({
      providers: [provideTestConfig(), provideSocketDouble()],
    });
    TestBed.inject(LiveService);
    events = TestBed.inject(LaunchEvents);
    socket = TestBed.inject(SocketDouble);
  });

  it("maps the launch's node events by their wire names", () => {
    const received: NodeEvent[] = [];
    const subscription = events
      .of(LAUNCH_ID)
      .subscribe((e) => received.push(e));

    const wire = [
      "node_running",
      "node_done",
      "node_progress",
      "node_not_ready",
      "node_sandbox_unavailable",
      "node_error",
      "node_flow",
      "node_reset",
      "node_gonna_repeat",
    ];
    wire.forEach((name) =>
      socket.receive(name, { launch: LAUNCH_ID, node: "node_one" }),
    );
    socket.receive("node_done", { launch: "launch_other", node: "node_one" });
    subscription.unsubscribe();

    expect(received.map((e) => e.type)).toEqual([
      "running",
      "done",
      "progress",
      "not_ready",
      "sandbox_unavailable",
      "error",
      "flow",
      "reset",
      "repeat",
    ]);
    expect(received.every((e) => e.node === "node_one")).toBe(true);
  });

  it("joins the launch room while subscribed and leaves it after", () => {
    const subscription = events.of(LAUNCH_ID).subscribe();
    const joined = socket.emittedEvents(SOCKET_EVENTS.joinRoom);
    const listening = socket.listenerCount();

    subscription.unsubscribe();

    expect(joined).toEqual([LAUNCH_ROOM(LAUNCH_ID)]);
    expect(listening).toBeGreaterThan(0);
    expect(socket.listenerCount()).toBe(0);
    expect(socket.emittedEvents(SOCKET_EVENTS.leaveRoom)).toEqual([
      LAUNCH_ROOM(LAUNCH_ID),
    ]);
  });

  it("tells when the launch started, in its room", () => {
    const starts: Date[] = [];
    const subscription = events
      .started(LAUNCH_ID)
      .subscribe((at) => starts.push(at));
    const joined = socket.emittedEvents(SOCKET_EVENTS.joinRoom);

    socket.receive("launch_started", {
      launch: "launch_other",
      startedAt: "2026-03-01T12:00:09.000Z",
    });
    socket.receive("launch_started", {
      launch: LAUNCH_ID,
      startedAt: "2026-03-01T12:00:05.000Z",
    });
    subscription.unsubscribe();

    expect(joined).toEqual([LAUNCH_ROOM(LAUNCH_ID)]);
    expect(starts).toEqual([new Date("2026-03-01T12:00:05.000Z")]);
    expect(socket.listenerCount()).toBe(0);
  });

  it("asks for a resync when the room is joined, the page shows again or the launch ends", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    socket.holdAcks = true;
    let resyncs = 0;
    const room = events.of(LAUNCH_ID).subscribe();
    const subscription = events.resyncs(LAUNCH_ID).subscribe(() => resyncs++);

    socket.acknowledge(SOCKET_EVENTS.joinRoom, { ok: true });
    document.dispatchEvent(new Event("visibilitychange"));
    socket.receive("pipeline_done", { launch: LAUNCH_ID });
    socket.receive("launch_ended", { launch: LAUNCH_ID, status: "done" });
    socket.receive("launch_ended", { launch: "launch_other", status: "done" });
    subscription.unsubscribe();
    room.unsubscribe();

    expect(resyncs).toBe(4);
  });
});
