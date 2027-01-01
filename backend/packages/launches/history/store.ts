import { ErrorsOrigin } from "models/error-groups";
import { InterruptCause } from "models/interrupt-cause";
import { LaunchRunStatus } from "models/launch-run";
import { ErrorKind } from "types/errors";

/** A value too large to archive, replaced by its size. */
export type Truncated = { truncated: true; size: number };

/** A Node of a Launch, as archived from its live state (ADR 0025). */
export type ArchivedNode = {
  _id: string;
  launch: string;
  node: string;
  // when it was archived: the sweep checks recent ones for a deleted Launch
  archivedAt: Date;
  // never truncated, so a finished Node keeps its run state: a long error
  // message is cut instead (fitStatus), progress is counts only
  status: object | null;
  state: object | Truncated | null;
  progress: object | null;
  inputs: object | Truncated;
  // the inputs left out of `inputs` as equal to the default of the pipeline
  // input named, which Flows into them: read from the snapshot (#950)
  inputDefaults?: { [input: string]: string };
  outputs: object | Truncated | null;
  children: object | Truncated | null;
  logs: { lines: object[]; dropped: number; truncated?: true };
};

/** What the live state of a Launch leaves to its history. */
export type ArchivedRun = {
  /** Kept as a snapshot shared by every Launch with the same one (ADR 0027). */
  pipeline: object;
  errors: string[];
  failures: object[];
  /** The outcome its run was recorded with; a stored status wins (#900). */
  status: LaunchRunStatus | null;
  interruptCause: InterruptCause | null;
  nodes: ArchivedNode[];
};

/** Plain values by the key of their pipeline output or input. */
export type Entries = { [key: string]: unknown };

/** Whose Launches a user sees in lists: theirs and those of Projects. */
export type LaunchVisibility = "all" | { user: string; projects: string[] };

/** A page of Launches, newest first. Every field narrows it. */
export type LaunchesPage = {
  visibleTo: LaunchVisibility;
  project?: string;
  /** `prefix` null for an unprefixed Deploy. */
  deploy?: { prefix: string | null; slug: string };
  launchedBy?: string;
  /**
   * Child Launches of this Launch, `"null"` for top-level Launches, `"child"`
   * for any Child Launch or `"any"` for both; unset is top-level only.
   */
  parent?: string;
  parentNode?: string;
  /** One failure matches every field; stored with no kind it is "app". */
  failure?: { node?: string; signature?: string; kind?: ErrorKind };
  since?: Date;
  /** The status it ended with, or `"unended"` for one that stored none. */
  status?: LaunchRunStatus | "unended";
  /** Launches before this cursor only. */
  cursor?: string;
  limit: number;
};

/**
 * What a page reads of each Launch: what the list's cards, the errors drawer,
 * `list_launches` and the status resolution use. Never the `archived`
 * outputs, the `launchRequest` or the `environment`, which holds the
 * Project's secrets: a finished Launch carries all of them (ADR 0025).
 * Each failure has its Node's title (`nodeTitle`), stored with it by the
 * archive (ADR 0027), so the errors drawer needs no pipeline.
 */
export const LISTED_FIELDS = [
  "launchedAt",
  "startedAt",
  "status",
  "interruptCause",
  "cursor",
  "launchedBy",
  "project._id",
  "project.title",
  "project.createdBy",
  "deploy",
  "calledVia",
  "parent",
  "parentNode",
  "callers",
  "comment",
  "errors",
  "inputs",
  "outputs",
  "failures",
];

/** A Launch as stored; only the fields asked for are there. */
export type StoredLaunch = {
  _id: string;
  status?: LaunchRunStatus;
  interruptCause?: InterruptCause;
};

/** When a Launch was launched and started. */
export type LaunchTimes = { _id: string; launchedAt: Date; startedAt?: Date };

export type StoredFailure = {
  message?: string;
  cause?: string;
  signature?: string;
};

/** New signatures of a Launch's failures, by their place in the list. */
export type SignedFailures = { _id: string; signatures: Map<number, string> };

/**
 * New values of a Launch's records. `launchRequest` and `inputs` replace what
 * is stored; the outputs are merged by key, so one stored meanwhile is kept.
 */
export type LaunchRewrite = {
  launchRequest?: unknown;
  inputs?: unknown;
  outputs?: Entries;
  archivedOutputs?: Entries;
  archivedOutputData?: Entries;
};

export type NodeRewrite = {
  _id: string;
  fields: { [field: string]: unknown };
};

/** The failed Launches of a Project that error groups are read from. */
export type ErrorGroupsQuery = {
  project: string;
  since: Date;
  origin: ErrorsOrigin;
  /** How many groups at most, those with the most Launches first. */
  limit: number;
};

export type ErrorGroupRow = {
  node: string;
  signature: string;
  kind: ErrorKind;
  launches: number;
  firstSeen: Date;
  lastSeen: Date;
  latest: {
    message: string;
    cause?: string | null;
    nodeTitle?: string | null;
  };
  origins: string[];
};

/**
 * The storage port of the Launch history: every Launch since it was launched,
 * and what its live state leaves when it ends (ADR 0025): its Nodes and its
 * pipeline (ADR 0027). It owns `launches`, `launchNodes` and
 * `pipelineSnapshots`; nothing else reads or writes them. It checks no
 * access: the caller does. Values are stored as data, whatever keys they hold
 * (#815). Unit tests swap the adapter for `MemoryLaunchHistory`.
 */
export interface LaunchHistory {
  /** Stores a new Launch; fails when its `_id` is taken. */
  add(launch: { _id: string }): Promise<void>;

  setStarted(id: string, startedAt: Date): Promise<void>;

  setInputs(id: string, inputs: unknown): Promise<void>;

  setErrors(id: string, errors: string[], failures: object[]): Promise<void>;

  /** The status a Launch ended with, and why: the first one stays. */
  setStatus(
    id: string,
    status: LaunchRunStatus,
    interruptCause: InterruptCause | null
  ): Promise<void>;

  /**
   * Stores a pipeline output over what it held, and its shown data in the
   * archive when there is one already (#900).
   */
  setOutput(
    id: string,
    key: string,
    output: object,
    shown: object
  ): Promise<void>;

  /**
   * Archives a run, over what an earlier archive wrote; false, with no Node
   * stored, when the Launch is gone. The Launch is not `archived` before
   * `completeArchive`, so a partial archive is never taken for one.
   */
  archive(id: string, run: ArchivedRun): Promise<boolean>;

  completeArchive(
    id: string,
    outputs: Entries,
    outputData: Entries
  ): Promise<void>;

  /** Merges shown outputs into a complete archive. */
  addArchivedData(id: string, outputData: Entries): Promise<void>;

  /** A Launch with these top-level fields (all by default), or null. */
  read<T extends object>(
    id: string,
    fields?: readonly string[]
  ): Promise<(T & { _id: string }) | null>;

  /** Those of these Launches that exist (and the user sees), in no order. */
  readMany<T extends object>(
    ids: string[],
    fields: readonly string[],
    visibleTo?: LaunchVisibility
  ): Promise<(T & { _id: string })[]>;

  /** A page of Launches with LISTED_FIELDS, newest first. */
  list(page: LaunchesPage): Promise<StoredLaunch[]>;

  /** The Child Launches of a Launch. */
  childrenOf(parent: string): Promise<string[]>;

  /**
   * The errors of a Project's failed Launches, grouped by Node, signature and
   * kind, with how many Launches failed, both read at once. A Launch counts
   * once per group.
   */
  errorGroups(
    query: ErrorGroupsQuery
  ): Promise<{ failed: number; groups: ErrorGroupRow[] }>;

  /** An archived Node, or null. */
  readNode(launch: string, node: string): Promise<ArchivedNode | null>;

  /** The archived Nodes of a Launch. */
  readNodes(launch: string): Promise<ArchivedNode[]>;

  /**
   * The plain pipeline of a `pipelineHash`, or null once it expired. `fields`
   * limits it to some of its top-level fields.
   */
  readPipeline(hash: string, fields?: string[]): Promise<object | null>;

  /** How many ended Launches were launched before a date. */
  countEndedBefore(before: Date): Promise<number>;

  /** The Launches launched before a date that ended, or that did not. */
  launchedBefore(
    before: Date,
    which: "ended" | "unended"
  ): AsyncIterable<string>;

  /** The ended Launches since a date with no complete archive, newest first. */
  unarchived(since: Date): AsyncIterable<LaunchTimes>;

  /** The Launches of a time that never ended, newest first. */
  unended(since: Date, before: Date): AsyncIterable<LaunchTimes>;

  /**
   * Deletes Launches with their archived Nodes, and answers how many Launches
   * went. The Nodes go first: a failure in between leaves the Launch to
   * delete again.
   */
  remove(ids: string[]): Promise<number>;

  /**
   * Deletes the Nodes archived since a date whose Launch is gone, and answers
   * of how many Launches.
   */
  removeOrphanNodes(since: Date): Promise<number>;

  /** Every Launch with failures. */
  withFailures(): AsyncIterable<{ _id: string; failures: StoredFailure[] }>;

  signFailures(signed: SignedFailures[]): Promise<void>;

  rewrite(id: string, changes: LaunchRewrite): Promise<void>;

  /** Replaces fields of archived Nodes. */
  rewriteNodes(changes: NodeRewrite[]): Promise<void>;

  /**
   * Keeps the pipelines a grace day longer than the Launches (ADR 0027).
   * Answers the seconds it set, or null when nothing changed.
   */
  syncPipelineRetention(keepDays: number): Promise<number | null>;
}
