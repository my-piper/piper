import redis from "app/redis";
import { Check } from "./probes";

export const redisCheck: Check = {
  name: "redis",
  run: () => redis.ping(),
};
