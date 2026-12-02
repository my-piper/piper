import { Provider } from "@angular/core";
import { Socket } from "ngx-socket-io";

/** socket.io's own connection events, which `LiveService` listens to for good. */
const CONNECTION_EVENTS = new Set(["connect", "disconnect", "connect_error"]);

/**
 * Controllable replacement for ngx-socket-io's Socket. Every instance owns
 * fresh listeners, so a new double per spec gives fully isolated event state.
 * Like socket.io it keeps each `on` listener until `off` removes that same
 * function; it has no `fromEvent`, which the app does not use (#618).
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

  private readonly listeners = new Map<
    string,
    ((payload: unknown) => void)[]
  >();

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
    this.listeners.set(event, [...this.listenersOf(event), callback]);
    return this;
  }

  /** Removes one registration of the callback, as socket.io's `off` does. */
  off(event: string, callback: (payload: unknown) => void) {
    const listeners = [...this.listenersOf(event)];
    const index = listeners.indexOf(callback);
    if (index >= 0) {
      listeners.splice(index, 1);
    }
    this.listeners.set(event, listeners);
    return this;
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

  /** Delivers a server event to every listener registered for it. */
  receive(event: string, payload: unknown) {
    this.listenersOf(event).forEach((listener) => listener(payload));
  }

  /**
   * Number of listeners for an event, or for all events except socket.io's
   * connection events.
   */
  listenerCount(event?: string): number {
    if (event !== undefined) {
      return this.listenersOf(event).length;
    }
    return Array.from(this.listeners.entries())
      .filter(([name]) => !CONNECTION_EVENTS.has(name))
      .reduce((count, [, listeners]) => count + listeners.length, 0);
  }

  emittedEvents(event: string): unknown[] {
    return this.emitted.filter((e) => e.event === event).map((e) => e.payload);
  }

  private listenersOf(event: string): ((payload: unknown) => void)[] {
    return this.listeners.get(event) || [];
  }
}

export function provideSocketDouble(socket = new SocketDouble()): Provider[] {
  return [
    { provide: SocketDouble, useValue: socket },
    { provide: Socket, useValue: socket },
  ];
}
