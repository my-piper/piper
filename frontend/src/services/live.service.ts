import { Injectable, NgZone } from "@angular/core";
import { Socket } from "ngx-socket-io";
import { distinctUntilChanged, filter, map, Observable, Subject } from "rxjs";
import { AppConfig } from "src/models/app-config";
import { sid } from "src/utils/string";

/** How long a `join_room` waits for the server's acknowledgement. */
const JOIN_TIMEOUT = 5000;
/** How often a join that failed or got no reply is asked again. */
const JOIN_RETRIES = 3;

/** The server's acknowledgement of `join_room` (backend/packages/sockets). */
type JoinReply = { ok: true } | { error: string };

@Injectable({ providedIn: "root" })
export class LiveService {
  rooms = new Map<string, Set<string>>();

  private connected = false;
  /** Changes on each connect and disconnect: older joins are dropped. */
  private session = 0;
  private readonly joins = new Subject<string>();

  constructor(
    public socket: Socket,
    config: AppConfig,
    private zone: NgZone,
  ) {
    // The server forgets a socket's rooms when it disconnects, so every
    // connect joins all tracked rooms again.
    this.socket.on("connect", () => {
      this.connected = true;
      this.session++;
      for (const name of this.rooms.keys()) {
        this.join(name);
      }
    });
    this.socket.on("disconnect", () => {
      this.connected = false;
      this.session++;
    });

    // The sockets service accepts only an authenticated handshake: connect
    // while signed in, with the current token.
    config.authorization$
      .pipe(
        map((authorization) => authorization?.token || null),
        distinctUntilChanged(),
      )
      .subscribe((token) => {
        this.socket.disconnect();
        this.connected = false;
        this.session++;
        if (token) {
          this.socket.auth = { token };
          this.socket.connect();
        }
      });
  }

  subscribe(name: string): () => void {
    const id = sid();

    let room = this.rooms.get(name);
    if (!room) {
      room = new Set<string>();
      this.rooms.set(name, room);
      if (this.connected) {
        this.join(name);
      }
    }

    room.add(id);
    let released = false;
    return () => {
      // Releasing twice must not drop refs of the room's later subscribers.
      if (released) {
        return;
      }
      released = true;

      room.delete(id);
      if (room.size <= 0 && this.rooms.get(name) === room) {
        if (this.connected) {
          this.socket.emit("leave_room", name);
        }
        this.rooms.delete(name);
      }
    };
  }

  /**
   * A server event while subscribed. Each subscription adds its own listener
   * to the socket and removes exactly that one on teardown. ngx-socket-io's
   * `fromEvent` is not used: its subscriber counter leaks once subscriptions
   * overlap, and every later subscription leaves another listener behind
   * (#618). Events are delivered inside the Angular zone, so change
   * detection runs after them as it did with `fromEvent`.
   */
  onEvent<T>(name: string): Observable<T> {
    return new Observable<T>((subscriber) => {
      const listener = (data: T) => this.zone.run(() => subscriber.next(data));
      this.socket.on(name, listener);
      return () => {
        this.socket.off(name, listener);
      };
    });
  }

  /**
   * Each time the room is joined, or joining it was given up: events sent
   * before may be lost, so its listeners load the state again.
   */
  joined(name: string): Observable<void> {
    return this.joins.pipe(
      filter((room) => room === name),
      map((): void => undefined),
    );
  }

  private join(name: string, attempt = 0) {
    const session = this.session;
    // A room released and subscribed again is another one: drop old replies.
    const room = this.rooms.get(name);
    let settled = false;
    const settle = (reply: JoinReply | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (session !== this.session || this.rooms.get(name) !== room) {
        return;
      }
      const retry = !reply || ("error" in reply && reply.error === "failed");
      if (retry && attempt < JOIN_RETRIES) {
        this.join(name, attempt + 1);
        return;
      }
      // Joined, refused or given up: polling still catches what is missed.
      this.joins.next(name);
    };
    const timer = setTimeout(() => settle(null), JOIN_TIMEOUT);
    this.socket.emit("join_room", name, (reply: JoinReply | undefined) =>
      settle(reply ?? null),
    );
  }
}
