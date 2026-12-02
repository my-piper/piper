import { ApplicationRef, NgZone } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { Socket } from "ngx-socket-io";
import { Subscription } from "rxjs";
import { LiveService } from "src/services/live.service";
import { userPlain } from "../../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../../helpers/config";
import { provideSocketDouble, SocketDouble } from "../../helpers/socket";

/**
 * `onEvent` replaces ngx-socket-io's `fromEvent`, whose subscriber counter
 * leaks once subscriptions overlap and leaves a listener behind on every
 * later subscription (#618).
 */
describe("LiveService.onEvent", () => {
  let live: LiveService;
  let socket: SocketDouble;

  beforeEach(() => {
    seedAuthorization(userPlain("owner"));
    TestBed.configureTestingModule({
      providers: [provideTestConfig(), provideSocketDouble()],
    });
    live = TestBed.inject(LiveService);
    socket = TestBed.inject(SocketDouble);
  });

  it("leaves no listener after overlapping subscriptions end", () => {
    const first = live.onEvent("node_done").subscribe();
    const second = live.onEvent("node_done").subscribe();
    first.unsubscribe();
    const third = live.onEvent("node_done").subscribe();
    second.unsubscribe();
    third.unsubscribe();

    for (let i = 0; i < 5; i++) {
      live.onEvent("node_done").subscribe().unsubscribe();
    }

    expect(socket.listenerCount("node_done")).toBe(0);
  });

  it("delivers each event once to every subscriber", () => {
    const seen: string[] = [];
    const first = live
      .onEvent<{ node: string }>("node_done")
      .subscribe(({ node }) => seen.push(`first:${node}`));
    const second = live
      .onEvent<{ node: string }>("node_done")
      .subscribe(({ node }) => seen.push(`second:${node}`));

    socket.receive("node_done", { node: "one" });
    first.unsubscribe();
    socket.receive("node_done", { node: "two" });
    second.unsubscribe();
    socket.receive("node_done", { node: "three" });

    expect(seen).toEqual(["first:one", "second:one", "second:two"]);
    expect(socket.listenerCount("node_done")).toBe(0);
  });

  it("delivers events inside the Angular zone", () => {
    const zone = TestBed.inject(NgZone);
    const inZone: boolean[] = [];
    const subscription = live
      .onEvent("node_done")
      .subscribe(() => inZone.push(NgZone.isInAngularZone()));

    zone.runOutsideAngular(() => socket.receive("node_done", {}));
    subscription.unsubscribe();

    expect(inZone).toEqual([true]);
  });
});

describe("LiveService.onEvent on ngx-socket-io's Socket", () => {
  it("removes its listeners from the socket.io socket", () => {
    seedAuthorization(userPlain("owner"));
    TestBed.configureTestingModule({
      providers: [
        provideTestConfig(),
        {
          provide: Socket,
          // autoConnect off: no connection is opened before the token, and
          // the spec signs out before LiveService could connect.
          useFactory: () =>
            new Socket(
              { url: "/", options: { autoConnect: false } },
              TestBed.inject(ApplicationRef),
            ),
        },
      ],
    });
    const socket = TestBed.inject(Socket);
    vi.spyOn(socket, "connect").mockReturnValue(socket);
    const live = TestBed.inject(LiveService);
    const subscriptions: Subscription[] = [];
    for (let i = 0; i < 3; i++) {
      subscriptions.push(live.onEvent("set_output").subscribe());
    }
    const listening = socket.listeners("set_output").length;

    subscriptions.forEach((s) => s.unsubscribe());
    live.onEvent("set_output").subscribe().unsubscribe();

    expect(listening).toBe(3);
    expect(socket.listeners("set_output")).toEqual([]);
  });
});
