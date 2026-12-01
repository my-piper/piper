import { createAdapter } from "@socket.io/redis-adapter";
import { watchConnection } from "app/redis/connection";
import { createClient } from "redis";
import { Server } from "socket.io";
import { createLogger } from "utils/logger";
import { closeOnShutdown } from "utils/shutdown";
import { REDIS_PASSWORD, REDIS_URL } from "./consts";

const logger = createLogger("io");

const pubClient = createClient({ url: REDIS_URL, password: REDIS_PASSWORD });
const subClient = pubClient.duplicate();
watchConnection(pubClient, logger.child({ client: "pub" }));
watchConnection(subClient, logger.child({ client: "sub" }));

logger.debug("Connecting to redis");
await Promise.all([pubClient.connect(), subClient.connect()]);

closeOnShutdown("io_redis", async () => {
  await Promise.all(
    [pubClient, subClient]
      .filter((client) => client.isOpen)
      .map((client) => (client.isReady ? client.quit() : client.disconnect()))
  );
});

export default new Server({ adapter: createAdapter(pubClient, subClient) });
