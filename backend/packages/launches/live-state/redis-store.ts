import redis from "app/redis/redis";
import { Command, Guard, LiveStore } from "./store";

// The client and a MULTI chain take the same commands; only what this adapter
// calls is listed.
type Target = {
  get(key: string): unknown;
  set(key: string, value: string, options?: object): unknown;
  del(key: string): unknown;
  exists(key: string): unknown;
  expire(key: string, ttl: number): unknown;
  sAdd(key: string, member: string): unknown;
  sIsMember(key: string, member: string): unknown;
  sMembers(key: string): unknown;
  rPush(key: string, values: string[]): unknown;
  lPush(key: string, values: string[]): unknown;
  lRange(key: string, start: number, stop: number): unknown;
  lTrim(key: string, start: number, stop: number): unknown;
  lRem(key: string, count: number, value: string): unknown;
  lPos(key: string, element: string): unknown;
  incrBy(key: string, by: number): unknown;
  hSetNX(key: string, field: string, value: string): unknown;
  hIncrBy(key: string, field: string, by: number): unknown;
  hSet(key: string, fields: Record<string, string>): unknown;
  hGet(key: string, field: string): unknown;
  hGetAll(key: string): unknown;
  sRem(key: string, member: string): unknown;
  hDel(key: string, field: string): unknown;
  zAdd(key: string, member: { score: number; value: string }): unknown;
  zRem(key: string, member: string): unknown;
  zScore(key: string, member: string): unknown;
  zRangeWithScores(key: string, start: number, stop: number): unknown;
  eval(
    script: string,
    options: { keys: string[]; arguments: string[] }
  ): unknown;
};

// The conditional commands run as scripts: Redis runs a script whole, inside a
// MULTI too, so nothing comes between its check and its write. A body reads
// its keys after the first `k` KEYS and its arguments after the first `a`
// ARGV, so a guard can take the first ones (see `execIf`).
type Body = (k: number, a: number) => string;
const SET_UNLESS: Body = (k, a) => `
if redis.call("EXISTS", KEYS[${k + 2}]) == 1 then return false end
return redis.call("SET", KEYS[${k + 1}], ARGV[${a + 1}], "EX", ARGV[${a + 2}])`;
const REPLACE: Body = (k, a) => `
if redis.call("GET", KEYS[${k + 1}]) ~= ARGV[${a + 1}] then return 0 end
redis.call("SET", KEYS[${k + 1}], ARGV[${a + 2}], "EX", ARGV[${a + 3}])
return 1`;
const DEL_UNLESS: Body = (k) => `
if redis.call("EXISTS", KEYS[${k + 2}]) == 1 then return 0 end
return redis.call("DEL", KEYS[${k + 1}])`;
const DEL_IF: Body = (k, a) => `
if redis.call("GET", KEYS[${k + 1}]) ~= ARGV[${a + 1}] then return 0 end
return redis.call("DEL", KEYS[${k + 1}])`;
// any other write: the command on its key with its arguments
const call =
  (name: string): Body =>
  (k, a) =>
    `return redis.call("${name}", KEYS[${k + 1}], unpack(ARGV, ${a + 1}))`;

type Script = { body: Body; keys: string[]; args: string[] };

// a write command as a script, or null for a read
function script(command: Command): Script | null {
  const { key } = command;
  switch (command.op) {
    case "setUnless":
      return {
        body: SET_UNLESS,
        keys: [key, command.unless],
        args: [command.value, String(command.ttl)],
      };
    case "replace":
      return {
        body: REPLACE,
        keys: [key],
        args: [command.from, command.value, String(command.ttl)],
      };
    case "delUnless":
      return { body: DEL_UNLESS, keys: [key, command.unless], args: [] };
    case "delIf":
      return { body: DEL_IF, keys: [key], args: [command.value] };
    case "set": {
      const { value, ttl, keepTtl, nx } = command;
      return {
        body: call("SET"),
        keys: [key],
        args: [
          value,
          ...(ttl ? ["EX", String(ttl)] : []),
          ...(keepTtl ? ["KEEPTTL"] : []),
          ...(nx ? ["NX"] : []),
        ],
      };
    }
    case "del":
      return { body: call("DEL"), keys: [key], args: [] };
    case "expire":
      return { body: call("EXPIRE"), keys: [key], args: [String(command.ttl)] };
    case "sAdd":
      return { body: call("SADD"), keys: [key], args: [command.member] };
    case "sRem":
      return { body: call("SREM"), keys: [key], args: [command.member] };
    case "rPush":
      return { body: call("RPUSH"), keys: [key], args: command.values };
    case "lPush":
      return { body: call("LPUSH"), keys: [key], args: command.values };
    case "lTrim":
      return {
        body: call("LTRIM"),
        keys: [key],
        args: [String(command.start), String(command.stop)],
      };
    case "lRem":
      return { body: call("LREM"), keys: [key], args: ["0", command.value] };
    case "incrBy":
      return { body: call("INCRBY"), keys: [key], args: [String(command.by)] };
    case "hSetNX":
      return {
        body: call("HSETNX"),
        keys: [key],
        args: [command.field, command.value],
      };
    case "hIncrBy":
      return {
        body: call("HINCRBY"),
        keys: [key],
        args: [command.field, String(command.by)],
      };
    case "hSet":
      return {
        body: call("HSET"),
        keys: [key],
        args: Object.entries(command.fields).flat(),
      };
    case "hDel":
      return { body: call("HDEL"), keys: [key], args: [command.field] };
    case "zAdd":
      return {
        body: call("ZADD"),
        keys: [key],
        args: [String(command.score), command.member],
      };
    case "zRem":
      return { body: call("ZREM"), keys: [key], args: [command.member] };
    case "get":
    case "exists":
    case "sIsMember":
    case "sMembers":
    case "lRange":
    case "lPos":
    case "hGet":
    case "hGetAll":
    case "zScore":
    case "zRangeWithScores":
      return null;
  }
}

// runs a conditional command as its own script
function evalScript(target: Target, { body, keys, args }: Script): unknown {
  return target.eval(body(0, 0), { keys, arguments: args });
}

// A guarded write: the script first checks that each guard's key (the first
// KEYS) holds its value (the first ARGV, one per guard with a value) or is
// absent, and writes nothing otherwise.
function evalGuarded(
  target: Target,
  guards: Guard[],
  { body, keys, args }: Script
): unknown {
  const values = guards.flatMap(({ value }) => (value === null ? [] : [value]));
  let arg = 0;
  const checks = guards.map(({ value }, i) =>
    value === null
      ? `if redis.call("EXISTS", KEYS[${i + 1}]) == 1 then return false end`
      : `if redis.call("GET", KEYS[${i + 1}]) ~= ARGV[${++arg}] then return false end`
  );
  return target.eval(
    [...checks, body(guards.length, values.length)].join("\n"),
    {
      keys: [...guards.map(({ key }) => key), ...keys],
      arguments: [...values, ...args],
    }
  );
}

// a script's reply as the client's own command would give it
function asCommandReply(command: Command, reply: unknown): unknown {
  switch (command.op) {
    case "expire":
    case "hSetNX":
      return reply === 1;
    default:
      return reply;
  }
}

function apply(target: Target, command: Command): unknown {
  switch (command.op) {
    case "get":
      return target.get(command.key);
    case "set": {
      const { key, value, ttl, keepTtl, nx } = command;
      return target.set(key, value, {
        ...(ttl ? { EX: ttl } : {}),
        ...(keepTtl ? { KEEPTTL: true } : {}),
        ...(nx ? { NX: true } : {}),
      });
    }
    case "setUnless":
    case "replace":
    case "delUnless":
    case "delIf":
      return evalScript(target, script(command));
    case "del":
      return target.del(command.key);
    case "exists":
      return target.exists(command.key);
    case "expire":
      return target.expire(command.key, command.ttl);
    case "sAdd":
      return target.sAdd(command.key, command.member);
    case "sIsMember":
      return target.sIsMember(command.key, command.member);
    case "sMembers":
      return target.sMembers(command.key);
    case "rPush":
      return target.rPush(command.key, command.values);
    case "lPush":
      return target.lPush(command.key, command.values);
    case "lRange":
      return target.lRange(command.key, command.start, command.stop);
    case "lTrim":
      return target.lTrim(command.key, command.start, command.stop);
    case "lRem":
      return target.lRem(command.key, 0, command.value);
    case "lPos":
      return target.lPos(command.key, command.value);
    case "incrBy":
      return target.incrBy(command.key, command.by);
    case "hSetNX":
      return target.hSetNX(command.key, command.field, command.value);
    case "hIncrBy":
      return target.hIncrBy(command.key, command.field, command.by);
    case "hSet":
      return target.hSet(command.key, command.fields);
    case "hGet":
      return target.hGet(command.key, command.field);
    case "hGetAll":
      return target.hGetAll(command.key);
    case "sRem":
      return target.sRem(command.key, command.member);
    case "hDel":
      return target.hDel(command.key, command.field);
    case "zAdd":
      return target.zAdd(command.key, {
        score: command.score,
        value: command.member,
      });
    case "zRem":
      return target.zRem(command.key, command.member);
    case "zScore":
      return target.zScore(command.key, command.member);
    case "zRangeWithScores":
      return target.zRangeWithScores(command.key, 0, -1);
  }
}

/**
 * Runs one command directly and a batch as one MULTI transaction. A guarded
 * batch is one MULTI too: it reads the guards' keys first and runs each write
 * as a script that checks the guards before it writes. Redis runs the MULTI
 * whole, and from Redis 7.2 on with one reading of the clock for the whole
 * transaction (7.0 reads it once per script), so a guard key cannot expire
 * between the reads and the checks: every write lands or none does. Piper
 * needs Redis 7.2 or later for this. The reads of a refused batch run but
 * are not returned.
 */
export const redisStore: LiveStore = {
  async exec(commands) {
    if (commands.length === 1) {
      return [await apply(redis as unknown as Target, commands[0])];
    }
    const multi = redis.multi();
    for (const command of commands) {
      apply(multi as unknown as Target, command);
    }
    return (await multi.exec()) as unknown[];
  },

  async execIf(guards, commands) {
    const multi = redis.multi();
    const target = multi as unknown as Target;
    for (const { key } of guards) {
      target.get(key);
    }
    for (const command of commands) {
      const write = script(command);
      if (write) {
        evalGuarded(target, guards, write);
      } else {
        apply(target, command);
      }
    }
    const all = (await multi.exec()) as unknown[];
    const held = all.slice(0, guards.length);
    if (guards.some(({ value }, i) => (held[i] ?? null) !== value)) {
      return null;
    }
    const replies = all.slice(guards.length);
    return replies.map((reply, i) =>
      script(commands[i]) ? asCommandReply(commands[i], reply) : reply
    );
  },
};
