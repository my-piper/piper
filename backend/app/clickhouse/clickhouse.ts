import { createClient } from "@clickhouse/client";
import {
  CLICKHOUSE_DB,
  CLICKHOUSE_PASSWORD,
  CLICKHOUSE_URL,
  CLICKHOUSE_USER,
} from "./consts";

export default createClient({
  url: CLICKHOUSE_URL,
  username: CLICKHOUSE_USER,
  password: CLICKHOUSE_PASSWORD,
  database: CLICKHOUSE_DB,
  clickhouse_settings: {
    date_time_input_format: "best_effort",
  },
  // the client's default idle_socket_ttl (2500 ms) stays below the server's
  // keep-alive timeout: a socket the server closed first answers
  // "socket hang up" when reused
  keep_alive: {
    enabled: true,
  },
});
