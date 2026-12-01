import { sid } from "utils/string";

/**
 * The identifiers of a new account: an opaque `_id` that says nothing about
 * the person, and the same value as their own Deploy prefix.
 */
export function newUserIds(): { _id: string; prefix: string } {
  const _id = sid();
  return { _id, prefix: _id };
}
