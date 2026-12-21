/**
 * The storage port of the Launch live state: the few Redis commands it uses,
 * as data. An adapter runs a batch of them in order and atomically, so a
 * transition that writes several keys is seen whole or not at all.
 */
export type Command =
  | { op: "get"; key: string }
  | {
      op: "set";
      key: string;
      value: string;
      // seconds; without it (and without keepTtl) the key never expires
      ttl?: number;
      keepTtl?: boolean;
      // only when the key is absent; the reply is then null instead of "OK"
      nx?: boolean;
    }
  // sets the key (with this expiry) only while `unless` is absent; the
  // check and the write are one step, so a batch that sets `unless` is seen
  // before or after it, never in between
  | { op: "setUnless"; key: string; value: string; ttl: number; unless: string }
  // sets the key (with this expiry) only while it holds exactly `from`, in
  // one step
  | { op: "replace"; key: string; from: string; value: string; ttl: number }
  | { op: "del"; key: string }
  // deletes the key only while `unless` is absent, in one step
  | { op: "delUnless"; key: string; unless: string }
  // deletes the key only while it holds exactly `value`, in one step
  | { op: "delIf"; key: string; value: string }
  | { op: "exists"; key: string }
  | { op: "expire"; key: string; ttl: number }
  | { op: "sAdd"; key: string; member: string }
  | { op: "sIsMember"; key: string; member: string }
  | { op: "sMembers"; key: string }
  | { op: "sRem"; key: string; member: string }
  | { op: "rPush"; key: string; values: string[] }
  | { op: "lPush"; key: string; values: string[] }
  | { op: "lRange"; key: string; start: number; stop: number }
  | { op: "lTrim"; key: string; start: number; stop: number }
  | { op: "lRem"; key: string; value: string }
  // the index of the first occurrence of a value in a list, or null
  | { op: "lPos"; key: string; value: string }
  | { op: "incrBy"; key: string; by: number }
  | { op: "hSetNX"; key: string; field: string; value: string }
  | { op: "hIncrBy"; key: string; field: string; by: number }
  | { op: "hSet"; key: string; fields: Record<string, string> }
  // one field of a hash, or null when the field or the hash is absent
  | { op: "hGet"; key: string; field: string }
  | { op: "hGetAll"; key: string }
  | { op: "hDel"; key: string; field: string }
  | { op: "zAdd"; key: string; member: string; score: number }
  | { op: "zRem"; key: string; member: string }
  // the member's score, or null when it is not in the sorted set
  | { op: "zScore"; key: string; member: string }
  // the whole sorted set, lowest score first
  | { op: "zRangeWithScores"; key: string };

/**
 * A condition a batch runs under: `key` holds exactly `value`, or with a
 * null value, `key` is absent.
 */
export type Guard = { key: string; value: string | null };

/**
 * Replies follow Redis: get gives a string or null, exists and the list and
 * counter commands a number, sIsMember a boolean, sMembers and lRange string
 * arrays, hGet a string or null, hGetAll a record (empty when the key is
 * absent), set "OK" or null, zScore a number or null, zRangeWithScores
 * `{ value, score }` pairs and the other removing and adding commands the
 * number of members they changed.
 * setUnless gives "OK" or null (as set), replace 1 when it wrote and 0 when
 * not, delUnless and delIf as del.
 */
export interface LiveStore {
  exec(commands: Command[]): Promise<unknown[]>;
  /**
   * Runs the batch as `exec` does, but only while every guard holds: the
   * checks and the batch are one step, so the batch runs whole or not at
   * all. Returns its replies, or null when a guard did not hold. The batch
   * must not write a guard's key.
   */
  execIf(guards: Guard[], commands: Command[]): Promise<unknown[] | null>;
}
