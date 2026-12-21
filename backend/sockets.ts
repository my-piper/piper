import "utils/env";
import "reflect-metadata";

import { createLogger } from "utils/logger";
import { mountHealth } from "api/health";
import express from "express";
import http from "http";
import { socketsAdapter } from "packages/health";
import { mongoCheck, requireMongo } from "packages/health/mongo";
import { authenticate, joinRoom, SocketData } from "packages/sockets";
import io from "./app/io";
import { onShutdown } from "./utils/shutdown";

const logger = createLogger("sockets");

await requireMongo(logger);

io.use(authenticate);

io.on("connection", (socket) => {
  const { user } = socket.data as SocketData;
  logger.debug(`User ${user._id} connected`);
  // Old clients send no acknowledgement callback.
  socket.on("join_room", async (room: unknown, ack?: unknown) => {
    const reply = await joinRoom(user, room, (name) => socket.join(name));
    if (typeof ack === "function") {
      ack(reply);
    }
  });
  socket.on("leave_room", (room: unknown) => {
    if (typeof room !== "string") {
      return;
    }
    logger.debug(`User ${user._id} left room ${room}`);
    socket.leave(room);
  });
  socket.on("disconnect", () => {
    logger.debug(`User ${user._id} disconnected`);
  });
});

const app = express();
mountHealth(app, { ready: [mongoCheck, socketsAdapter(io)] });

const server = http.createServer(app);
io.attach(server);

export const PORT =
  (() => {
    const port = process.env["SOCKETS_PORT"];
    if (port) {
      return parseInt(port);
    }
    return 0;
  })() || 80;

server.listen(PORT, () => {
  logger.debug("Sockets is running");
});

// io.close() disconnects the clients and closes the HTTP server too.
onShutdown(logger, () => new Promise((resolve) => io.close(() => resolve())));
