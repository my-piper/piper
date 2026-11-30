import redis from "core-kit/packages/redis";
import { Check } from "./probes";

export const redisCheck: Check = {
  name: "redis",
  run: () => redis.ping(),
};
