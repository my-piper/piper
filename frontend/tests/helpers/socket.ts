import { Provider } from "@angular/core";
import { Socket } from "ngx-socket-io";
import { Observable, Subject } from "rxjs";

/**
 * Controllable replacement for ngx-socket-io's Socket. Every instance owns
 * fresh Subjects, so a new double per spec gives fully isolated event state.
 */
export class SocketDouble {
  readonly emitted: { event: string; payload: unknown }[] = [];
  /** Acknowledgement callbacks of emits, not answered yet, in order. */
  private readonly acks: { event: string; ack: (reply: unknown) => void }[] =
    [];
  /** Handshake payload of every `connect()`, in order. */
  readonly connects: unknown[] = [];
  auth: unknown = null;
  connected = false;
  /**
   * By default the double accepts every `join_room` at once, like a server
   * (backend/packages/sockets/join-room.ts). Set to keep acknowledgements
   * for `acknowledge`.
   */
  holdAcks = false;

  private readonly subjects = new Map<string, Subject<unknown>>();
  private readonly listeners = new Map<string, number>();

  emit(event: string, payload?: unknown, ack?: (reply: unknown) => void) {
    this.emitted.push({ event, payload });
    if (!ack) {
      return;
    }
    if (!this.holdAcks && event === "join_room") {
      ack({ ok: true });
      return;
    }
    this.acks.push({ event, ack });
  }

  /** The server acknowledges the oldest unanswered emit of an event. */
  acknowledge(event: string, reply: unknown) {
    const index = this.acks.findIndex((a) => a.event === event);
    if (index < 0) {
      throw new Error(`No unanswered ${event} to acknowledge`);
    }
    const [{ ack }] = this.acks.splice(index, 1);
    ack(reply);
  }

  on(event: string, callback: (payload: unknown) => void) {
    this.subject(event).subscribe(callback);
  }

  /** Connects at once, like a server that accepts the handshake. */
  connect() {
    this.connects.push(this.auth);
    this.connected = true;
    this.receive("connect", undefined);
  }

  disconnect() {
    if (!this.connected) {
      return;
    }
    this.connected = false;
    this.receive("disconnect", "io client disconnect");
  }

  /** A dropped connection that socket.io reconnects on its own. */
  reconnect() {
    this.connected = false;
    this.receive("disconnect", "transport close");
    this.connect();
  }

  fromEvent<T>(event: string): Observable<T> {
    return new Observable<T>((subscriber) => {
      this.listeners.set(event, (this.listeners.get(event) || 0) + 1);
      const subscription = this.subject(event).subscribe((payload) =>
        subscriber.next(payload as T),
      );
      return () => {
        subscription.unsubscribe();
        this.listeners.set(event, this.listeners.get(event) - 1);
      };
    });
  }

  /** Delivers a server event to every current `fromEvent` subscriber. */
  receive(event: string, payload: unknown) {
    this.subject(event).next(payload);
  }

  /** Number of open `fromEvent` subscriptions for an event (or all events). */
  listenerCount(event?: string): number {
    if (event !== undefined) {
      return this.listeners.get(event) || 0;
    }
    return Array.from(this.listeners.values()).reduce((a, b) => a + b, 0);
  }

  emittedEvents(event: string): unknown[] {
    return this.emitted.filter((e) => e.event === event).map((e) => e.payload);
  }

  private subject(event: string): Subject<unknown> {
    let subject = this.subjects.get(event);
    if (!subject) {
      subject = new Subject<unknown>();
      this.subjects.set(event, subject);
    }
    return subject;
  }
}

export function provideSocketDouble(socket = new SocketDouble()): Provider[] {
  return [
    { provide: SocketDouble, useValue: socket },
    { provide: Socket, useValue: socket },
  ];
}
