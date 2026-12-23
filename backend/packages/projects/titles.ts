import mongo from "app/mongo";
import escapeRegExp from "lodash/escapeRegExp";
import { DataError } from "types/errors";
import { MongoServerError } from "mongodb";
import { ConflictError } from "types/errors";

export const TITLE_MIN_LENGTH = 5;
export const TITLE_MAX_LENGTH = 160;

/**
 * A title as saved: without outer spaces, 5 to 160 characters long. The
 * pipeline name's own rule counts the spaces, so a rename or an import
 * checks the trimmed title here.
 */
export function cleanTitle(name: string) {
  const title = name.trim();
  const { length } = [...title];
  if (length < TITLE_MIN_LENGTH || length > TITLE_MAX_LENGTH) {
    throw new DataError(
      `Project title must have ${TITLE_MIN_LENGTH} to ${TITLE_MAX_LENGTH} characters`
    );
  }
  return title;
}

/**
 * Compares titles ignoring case; the unique index `owner_title_unique`
 * (migrations/mongo) is built with the same collation.
 */
export const TITLE_COLLATION = { locale: "en", strength: 2 };

export const TITLE_TAKEN = "A project with this title already exists";

/**
 * Whether another Project of the owner than `except` already has the title.
 * Titles are unique per owner: a user sees only their own projects, so other
 * users' titles must neither block nor be revealed.
 */
export async function isTitleTaken(
  title: string,
  owner: string,
  except?: string
) {
  const found = await mongo.projects
    .find(
      {
        "createdBy._id": owner,
        title,
        ...(except !== undefined ? { _id: { $ne: except } } : {}),
      },
      { collation: TITLE_COLLATION, projection: { _id: 1 } }
    )
    .limit(1)
    .toArray();
  return found.length > 0;
}

export async function checkTitleFree(
  title: string,
  owner: string,
  except?: string
) {
  if (await isTitleTaken(title, owner, except)) {
    throw new ConflictError(TITLE_TAKEN);
  }
}

/** `title (n)`, the base cut so the whole stays within the length limit. */
export function numberedTitle(title: string, n: number) {
  const suffix = ` (${n})`;
  const chars = [...title];
  const base =
    chars.length + suffix.length > TITLE_MAX_LENGTH
      ? chars.slice(0, TITLE_MAX_LENGTH - suffix.length).join("")
      : title;
  return base + suffix;
}

/** The title, or `title (1)` when it is too short for a Project. */
export function longEnoughTitle(title: string) {
  return [...title].length < TITLE_MIN_LENGTH ? numberedTitle(title, 1) : title;
}

/**
 * The title itself when no Project of the owner has it, otherwise the first
 * free `title (n)` from 2 on; used where the user can't choose the title
 * (imports).
 */
export async function freeTitle(title: string, owner: string) {
  // short enough to match the cut bases of numbered titles too
  const prefix = escapeRegExp([...title].slice(0, 100).join(""));
  const similar = await mongo.projects
    .find<{
      title: string;
    }>(
      {
        "createdBy._id": owner,
        title: { $regex: new RegExp(`^${prefix}`, "i") },
      },
      { projection: { title: 1 } }
    )
    .toArray();
  const taken = new Set(similar.map(({ title }) => title.toLowerCase()));

  if (!taken.has(title.toLowerCase())) {
    return title;
  }
  for (let n = 2; ; n++) {
    const numbered = numberedTitle(title, n);
    if (!taken.has(numbered.toLowerCase())) {
      return numbered;
    }
  }
}

/**
 * `title (copy)`, or `title (copy n)` from 2 on, the base cut so the whole
 * stays within the length limit.
 */
export function copyTitle(title: string, n = 1) {
  const suffix = n > 1 ? ` (copy ${n})` : " (copy)";
  const chars = [...title];
  const base =
    chars.length + suffix.length > TITLE_MAX_LENGTH
      ? chars.slice(0, TITLE_MAX_LENGTH - suffix.length).join("")
      : title;
  return base + suffix;
}

/** The first `title (copy …)` no Project of the owner has; for a clone. */
export async function freeCopyTitle(title: string, owner: string) {
  for (let n = 1; ; n++) {
    const candidate = copyTitle(title, n);
    if (!(await isTitleTaken(candidate, owner))) {
      return candidate;
    }
  }
}

/** Turns the unique index's duplicate-key error into a 409. */
export function titleConflict(e: unknown) {
  return e instanceof MongoServerError &&
    e.code === 11000 &&
    "title" in (e.keyPattern ?? {})
    ? new ConflictError(TITLE_TAKEN)
    : e;
}
