import { User } from "models/user";
import { createLogger } from "utils/logger";
import { authorizeRoom } from "./authorize-room";

const logger = createLogger("sockets");

/**
 * The reply to `join_room`, sent as its socket.io acknowledgement. The client
 * loads what it may have missed once it gets one, and asks again after a
 * `failed` or no reply at all.
 */
export type JoinRoomReply =
  | { ok: true }
  | { error: "invalid" | "forbidden" | "failed" };

/** Joins `room` with `join` when the user may; tells the client how it went. */
export async function joinRoom(
  user: User,
  room: unknown,
  join: (room: string) => void
): Promise<JoinRoomReply> {
  if (typeof room !== "string") {
    return { error: "invalid" };
  }
  try {
    if (!(await authorizeRoom(user, room))) {
      logger.warn(`User ${user._id} may not join room ${room}`);
      return { error: "forbidden" };
    }
  } catch (err) {
    logger.error(err);
    return { error: "failed" };
  }
  logger.debug(`User ${user._id} joined room ${room}`);
  join(room);
  return { ok: true };
}
