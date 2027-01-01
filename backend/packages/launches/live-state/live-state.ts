import { toInstance, toPlain } from "utils/transform";
import { InterruptCause, toInterruptCause } from "models/interrupt-cause";
import { Launch, LaunchFailure } from "models/launch";
import { LaunchRunStatus } from "models/launch-run";
import { RunScope } from "models/run-scope";
import { NodeInput, NodeProgress, NodeStatus } from "models/node";
import { Primitive } from "types/primitive";
import type { ErrorKind } from "types/errors";
import { fromRedisValue, toRedisValue } from "utils/redis";
import { isFinished, requiredOutputs } from "../finished";
import {
  ACTIVE_SCOPES,
  LAUNCH,
  JOBS_LISTED,
  LAUNCH_ACTIVE_UNTIL,
  LAUNCH_PLANNED_JOBS,
  LAUNCH_ACTIVE_WINDOW,
  LAUNCH_ARCHIVED_GRACE,
  launchExpired,
  LAUNCH_HEARTBEAT,
  LAUNCH_HEARTBEAT_EXPIRED,
  LAUNCH_INTERRUPT_CAUSE,
  LAUNCH_INTERRUPTED,
  LAUNCH_RUN_RECORDED,
  LAUNCH_WAITING_HEARTBEAT_EXPIRED,
  LAUNCH_WOKEN,
  LAUNCH_WOKEN_EXPIRED,
  NODE_CHILDREN,
  NODE_EXECUTION,
  NODE_FLOWS,
  NODE_INPUT,
  NODE_JOB_DUE,
  NODE_JOBS,
  NODE_LOGS,
  NODE_LOGS_DROPPED,
  NODE_LOGS_LIMIT,
  NODE_OUTPUTS,
  NODE_LAST_RUN,
  NODE_PROCESSED_LOCK,
  NODE_PROCESSING_LOCK,
  NODE_PROCESSING_TIMEOUT,
  NODE_PROGRESS,
  NODE_REPEAT_JOB,
  NODE_STATE,
  NODE_STATUS,
  PIPELINE_ERRORS,
  PIPELINE_FAILURES,
  PIPELINE_USER_ERRORS,
  PIPELINE_OUTPUT,
  PIPELINE_OUTPUT_DATA,
  RUNNING_LAUNCHES,
  RUNNING_LAUNCHES_INFO,
  SCOPES_MAX_CONCURRENT,
  UNSTARTED_LAUNCHES,
  UNSTARTED_UNSCOPED_LAUNCHES,
} from "./keys";
import { Command, Guard, LiveStore } from "./store";

const LOCKED = "x";

// A Node's status as stored. Interrupting finds running Nodes by this exact
// value, so every status is written through here.
function statusJson(state: NodeStatus["state"], error?: string): string {
  return JSON.stringify(
    toPlain(new NodeStatus(error === undefined ? { state } : { state, error }))
  );
}
const RUNNING = statusJson("running");

/** A value a Node input gets: from the launch request, a default or a Flow. */
export type InputValue = { node: string; input: string; value: Primitive };

/** What a Node's completion writes, in the order it applies. */
export type NodeCompletion = {
  // the converted outputs; absent when the result carried none
  outputs?: Record<string, Primitive>;
  // the Node does not run again until a Flow into it reruns it
  processed: boolean;
  // inputs of the Node itself that are cleared for its next run
  resetInputs?: string[];
  // values its Flows carry to downstream Node inputs
  inputs?: InputValue[];
  // its Flows that are done, by the Node they lead to
  flows?: { node: string; flow: string }[];
  // downstream Nodes that run again: their status, state, children,
  // progress and processed lock are cleared
  rerun?: string[];
  // values it gives to pipeline outputs
  pipelineOutputs?: Record<string, Primitive>;
  // the jobs of the Nodes that follow, planned once it has landed
  jobs?: string[];
};

/** How a Node's failed attempt ends. */
export type NodeFailure =
  // it runs again: the backoff is counted as wait time of the next run
  | { outcome: "retry"; job: string; dueAt: number }
  // no attempts are left: the error joins the end of the Launch's errors.
  // The Node no longer repeats from the failed job `job`, when given; a
  // failure of another job leaves the repeat to its own job
  | ({ outcome: "exhausted"; job?: string } & FailureCause)
  // it cannot run again: the error goes first among the Launch's errors.
  // `user` counts it as a user error (see `failedByUser`)
  | ({ outcome: "fatal"; job?: string; user?: boolean } & FailureCause);

/**
 * What a final failure records besides its error: `child` is the Child
 * Launch whose failure failed the Node, `cause` the error with no Child
 * Launch keys or ids (see LaunchFailure).
 */
export type FailureCause = { child?: string; cause?: string };

/**
 * Who writes a Node's outcome: the run that holds the processing lock (its
 * token), the queue's failure hook after the failed run released the lock
 * (`{ released }`, that run's token), or a writer that knows no run (null).
 * See LaunchLiveState.
 */
export type OutcomeWriter = string | null | { released: string };

/**
 * How a job's attempt to start a Node went: it took the processing lock
 * (`started`), another run holds the lock (`holder`, that run's token), or
 * the Node repeats from another queue job (`repeatJob`), which runs it next.
 */
export type NodeStart =
  | { started: true }
  | { holder: string }
  | { repeatJob: string };

/** A Node's open execution: its invocations until the final outcome. */
export type OpenExecution = {
  startedAt: number;
  finishedAt: number;
  waitMs: number;
  activeMs: number;
  invocations: number;
  attempts: number;
};

export type Invocation = {
  startedAt: Date;
  finishedAt: number;
  waitMs: number;
  durationMs: number;
  attempt: number;
};

/** A started Launch that has not finished, as the runtime gauges see it. */
export type RunningLaunch = {
  launch: string;
  // when it started, in ms
  startedAt: number;
  // until when it counts as active, in ms; null when nothing set it yet
  activeUntil: number | null;
  // it has a heartbeat: a Node of it runs or it waits for its turn
  heartbeat: boolean;
  project: string | null;
  // the Project's title
  projectTitle: string | null;
  pipeline: string | null;
};

/** A concurrency scope that has Launches in it. */
export type ActiveScope = {
  scope: string;
  // as the scope's newest Launch set it (ADR 0032); null when it is
  // unlimited or none did
  maxConcurrent: number | null;
  // its live Launches that have not started yet
  waiting: number;
  // the Launches in its list, in order, live or not
  launches: string[];
};

/** A Launch no Node of which has started yet. */
export type UnstartedLaunch = {
  launch: string;
  // when it was launched, in ms
  launchedAt: number;
  // whether it runs in a concurrency scope
  scoped: boolean;
};

/** What the live state tells about how a Launch is doing. */
export type LaunchActivity = {
  // the status its run was recorded with; null while none was
  recorded: LaunchRunStatus | null;
  // it was interrupted (its run may not be recorded yet)
  interrupted: boolean;
  // why it was interrupted; null when it was not, or before causes were kept
  interruptCause: InterruptCause | null;
  // until when it counts as active, in ms; null when nothing set it
  activeUntil: number | null;
  // it has a heartbeat: a Node of it runs or it waits for its turn
  heartbeat: boolean;
  // its live state has not expired
  live: boolean;
};

/** What the live state tells about how a Launch ended. */
export type LiveEndSigns = {
  // the status its run was recorded with; null while none was
  recorded: LaunchRunStatus | null;
  // every pipeline output it waits for has a value
  outputsSet: boolean;
  // null while it is not interrupted
  interruptedAt: Date | null;
  // null when it was not interrupted, or before causes were kept
  interruptCause: InterruptCause | null;
  // its errors, a fatal one first, and the same with their Nodes
  errors: string[];
  failures: LaunchFailure[];
};

// what the gauges label a running Launch with
type RunningInfo = Pick<RunningLaunch, "project" | "projectTitle" | "pipeline">;

/**
 * The Launches a concurrency scope dropped on a read: `ended` ones were over
 * without having left it, `lapsed` ones lost their heartbeat before they
 * started.
 */
export type ScopeDrops = { ended: number; lapsed: number };

/**
 * How a new Launch changed its scope's limit (ADR 0032): `from` is the limit
 * before, null when the scope had none set, and `to` the Launch's own; 0 (or
 * less) is unlimited.
 */
export type ScopeLimitChange = { from: number | null; to: number };

/**
 * Whether a Launch sets its scope's limit when it joins (ADR 0032): every new
 * one does, but a Draft test, which only tries a Draft's config out, and the
 * Launch of a Test Case, which runs the saved Project (ADR 0040).
 */
export function setsScopeLimit({
  scope,
  calledVia,
}: Pick<Launch, "scope" | "calledVia">): boolean {
  return !!scope?.activated && calledVia !== "draft" && calledVia !== "test";
}

// how many replies `overChecks` gives, and whether those from `at` on tell
// that the Launch is over
const OVER_CHECKS = 3;
function isOver(checks: unknown[], at: number): boolean {
  return checks[at] === 0 || checks[at + 1] === 1 || checks[at + 2] === 1;
}

/**
 * The live state of Launches: what runs, waits, failed or finished, and the
 * values passing between Nodes. It owns the storage layout and the expiry of
 * every key, and applies each transition in one atomic batch. Its interface
 * speaks of Launches and Nodes; the store under it is Redis in production and
 * memory in unit tests.
 *
 * Stopped wins: interrupting a Launch marks each of its running Nodes
 * `stopped` in the same batch that marks the Launch interrupted, and from
 * then on no status write of the Launch lands. A run that was in flight and
 * completes, fails or starts later leaves the status as it is (each status
 * write checks the interrupt in one step with the write), so a Node never
 * stays `running` after the interrupt, nor turns `done` or `error` after it
 * was stopped.
 *
 * One run at a time: a job runs a Node only while it owns the Node's
 * processing lock, taken atomically (SET NX) with a token of that run. The
 * lock lasts NODE_PROCESSING_TIMEOUT and the run's heartbeat extends it, but
 * only while the run still owns it (`nodeBeats`); the run releases it only
 * while it holds its own token (`nodeStopped`). So a run never extends or
 * deletes another run's lock, and a crashed run's lock lapses on its own.
 * A job that finds the lock taken does not run the Node (`nodeStarted`
 * returns the holder) and plans a retry instead.
 *
 * The outcome is the lock holder's: a run's outcome (`nodeCompleted`,
 * `nodeRepeats`, `nodeFailed`) lands only while that run still owns the
 * lock, checked in one step with the writes. A run whose lock lapsed (and
 * maybe went to another run) writes none of them: no status, outputs, Flows,
 * processed marker or repeat state, and each of these says so, so that the
 * run also skips what follows the write.
 *
 * The queue's failure hook writes after the run released the lock, so it
 * holds none. With the failed run's token (`{ released }`) its failure lands
 * only while no run holds the lock and no later run took it since: the
 * winner of the lock is recorded as the Node's last run (`nodeStarted`), so
 * a retry that started, or even completed, the Node in between keeps its
 * outcome. Without a token (a job that failed before it took the lock, or
 * one the queue found stalled) the failure lands while no run holds the lock.
 *
 * One repeat chain (#622): a Node that repeats runs again from the job that
 * repeated it, and only from that job. `nodeRepeats` records the job, and
 * while it is recorded `nodeStarted` gives the free lock to no other job: a
 * job planned meanwhile (an upstream trigger, a kick, a retry) does not run
 * the Node, and the inputs written for it are read by the repeat when it is
 * due. The record goes when the Node completes (`nodeCompleted`), its job
 * fails for good (`nodeFailed`), or the job ends without running it again: it passes
 * the record on to the retry it planned (`passRepeat`) or gives it up
 * (`repeatEnded`).
 */
export class LaunchLiveState {
  constructor(private readonly store: LiveStore) {}

  private async one<T>(command: Command): Promise<T> {
    const [reply] = await this.store.exec([command]);
    return reply as T;
  }

  private async readJson(key: string): Promise<object | null> {
    return this.parseJson(await this.one<string | null>({ op: "get", key }));
  }

  private parseJson(json: string | null): object | null {
    return json ? (JSON.parse(json) as object) : null;
  }

  private setJson(key: string, data: object, ttl = launchExpired()): Command {
    return { op: "set", key, value: JSON.stringify(data), ttl };
  }

  // the Launch counts as active until LAUNCH_ACTIVE_WINDOW after `at` (ms)
  private activeAfter(launch: string, at: number): Command {
    return {
      op: "set",
      key: LAUNCH_ACTIVE_UNTIL(launch),
      value: String(at + LAUNCH_ACTIVE_WINDOW),
      ttl: launchExpired(),
    };
  }

  // ---- Launch

  /**
   * Stores a new Launch with its first Node inputs, and queues it in its
   * concurrency scope when it has one. A Launch that sets its scope's limit
   * (`setsScopeLimit`) answers how it changed it, read in the same step;
   * others answer null.
   */
  async create(
    launch: Launch,
    inputs: InputValue[]
  ): Promise<ScopeLimitChange | null> {
    const { _id, pipeline, scope } = launch;
    const setsLimit = setsScopeLimit(launch);
    const replies = await this.store.exec([
      // first, so its reply is the first
      ...(setsLimit
        ? [
            {
              op: "hGet",
              key: SCOPES_MAX_CONCURRENT,
              field: scope.id,
            } satisfies Command,
          ]
        : []),
      ...inputs.map(
        ({ node, input, value }): Command => ({
          op: "set",
          key: NODE_INPUT(_id, node, input),
          value: toRedisValue(
            pipeline.nodes.get(node).inputs.get(input).type,
            value
          ),
          ttl: launchExpired(),
        })
      ),
      this.setJson(LAUNCH(_id), toPlain(launch)),
      ...(launch.startedAt ? this.indexRunning(launch) : []),
      ...(scope?.activated ? this.joinScope(launch, setsLimit) : []),
      // a scoped Launch that has not started, or one without a scope, kicked
      // at once: until its first Node starts
      ...(scope?.activated && launch.startedAt
        ? []
        : [
            {
              op: "hSet",
              key: scope?.activated
                ? UNSTARTED_LAUNCHES
                : UNSTARTED_UNSCOPED_LAUNCHES,
              fields: {
                [_id]: String((launch.launchedAt ?? new Date()).getTime()),
              },
            } satisfies Command,
          ]),
    ]);
    if (!setsLimit) {
      return null;
    }
    const from = replies[0] as string | null;
    return {
      from: from === null ? null : Number(from),
      to: scope.maxConcurrent,
    };
  }

  /** Saves a Launch that has started, keeping its expiry. */
  async started(launch: Launch): Promise<void> {
    await this.store.exec([
      {
        op: "set",
        key: LAUNCH(launch._id),
        value: JSON.stringify(toPlain(launch)),
        keepTtl: true,
      },
      ...(launch.startedAt ? this.indexRunning(launch) : []),
    ]);
  }

  // the Launch joins the index of running Launches
  private indexRunning({
    _id,
    startedAt,
    project,
    pipeline,
  }: Launch): Command[] {
    const info: RunningInfo = {
      project: project?._id ?? null,
      projectTitle: project?.title ?? null,
      pipeline: pipeline?.name ?? null,
    };
    return [
      {
        op: "zAdd",
        key: RUNNING_LAUNCHES,
        member: _id,
        score: startedAt.getTime(),
      },
      {
        op: "hSet",
        key: RUNNING_LAUNCHES_INFO,
        fields: { [_id]: JSON.stringify(info) },
      },
    ];
  }

  // the Launch leaves the indexes of Launches no Node of which has started,
  // the scoped and the unscoped one
  private unindexUnstarted(launch: string): Command[] {
    return [UNSTARTED_LAUNCHES, UNSTARTED_UNSCOPED_LAUNCHES].map(
      (key): Command => ({ op: "hDel", key, field: launch })
    );
  }

  // the Launch leaves the index of running Launches
  private unindexRunning(launch: string): Command[] {
    return [
      { op: "zRem", key: RUNNING_LAUNCHES, member: launch },
      { op: "hDel", key: RUNNING_LAUNCHES_INFO, field: launch },
    ];
  }

  // the Launch queues in its scope, which becomes active. It joins with a
  // waiting Launch's heartbeat: the scope drops a queued Launch without one as
  // dead, and its own run_launch job, which beats from then on, may not have
  // run yet. With `setsLimit` its limit becomes the scope's, 0 when it is
  // unlimited (ADR 0032)
  private joinScope(
    { _id, scope }: Pick<Launch, "_id" | "scope">,
    setsLimit: boolean
  ): Command[] {
    return [
      {
        op: "set",
        key: LAUNCH_HEARTBEAT(_id),
        value: new Date().toISOString(),
        ttl: LAUNCH_WAITING_HEARTBEAT_EXPIRED,
      },
      { op: "rPush", key: scope.id, values: [_id] },
      { op: "sAdd", key: ACTIVE_SCOPES, member: scope.id },
      ...(setsLimit
        ? [
            {
              op: "hSet",
              key: SCOPES_MAX_CONCURRENT,
              fields: {
                [scope.id]: String(
                  scope.maxConcurrent > 0 ? scope.maxConcurrent : 0
                ),
              },
            } satisfies Command,
          ]
        : []),
    ];
  }

  /**
   * Sets a scope's limit as its Project saved it (ADR 0034), 0 for unlimited,
   * and answers how it changed it, read in the same step. A scope with no
   * Launch in its list is left alone and answers null: its next Launch sets
   * the limit when it joins.
   */
  async setScopeLimit(
    scope: string,
    maxConcurrent: number
  ): Promise<ScopeLimitChange | null> {
    const to = maxConcurrent > 0 ? maxConcurrent : 0;
    const [listed] = await this.store.exec([{ op: "exists", key: scope }]);
    if (listed !== 1) {
      return null;
    }
    const [from] = await this.store.exec([
      { op: "hGet", key: SCOPES_MAX_CONCURRENT, field: scope },
      {
        op: "hSet",
        key: SCOPES_MAX_CONCURRENT,
        fields: { [scope]: String(to) },
      },
    ]);
    return { from: from === null ? null : Number(from), to };
  }

  /**
   * The scope's limit as its Project or its newest Launch set it (ADR 0032,
   * ADR 0034): 0 when it is unlimited, null when none set it, e.g. since the
   * scope emptied.
   */
  async scopeLimit(scope: string): Promise<number | null> {
    const limit = await this.one<string | null>({
      op: "hGet",
      key: SCOPES_MAX_CONCURRENT,
      field: scope,
    });
    return limit === null || limit === undefined ? null : Number(limit);
  }

  async getPlain(launch: string): Promise<object | null> {
    return this.readJson(LAUNCH(launch));
  }

  async get(launch: string): Promise<Launch | null> {
    const plain = await this.getPlain(launch);
    return plain ? toInstance(plain, Launch) : null;
  }

  async exists(launch: string): Promise<boolean> {
    return (await this.one<number>({ op: "exists", key: LAUNCH(launch) })) > 0;
  }

  /**
   * Interrupts the Launch: it is no longer running, and its running Nodes are
   * stopped. Returns the Nodes it stopped (none when it was interrupted
   * already or its state expired). The first cause given stays: interrupting
   * it again keeps it.
   */
  async interrupt(
    launch: string,
    cause: InterruptCause,
    at = new Date()
  ): Promise<string[]> {
    // the Nodes of a Launch never change, so reading them first is safe
    const nodes = [
      ...((await this.get(launch))?.pipeline?.nodes?.keys() ?? []),
    ];
    const replies = await this.store.exec([
      {
        op: "set",
        key: LAUNCH_INTERRUPTED(launch),
        value: at.toISOString(),
        ttl: launchExpired(),
      },
      {
        op: "set",
        key: LAUNCH_INTERRUPT_CAUSE(launch),
        value: cause,
        ttl: launchExpired(),
        nx: true,
      },
      ...this.unindexRunning(launch),
      ...this.unindexUnstarted(launch),
      ...nodes.map(
        (node): Command => ({
          op: "replace",
          key: NODE_STATUS(launch, node),
          from: RUNNING,
          value: statusJson("stopped"),
          ttl: launchExpired(),
        })
      ),
    ]);
    const stopped = replies.slice(replies.length - nodes.length);
    return nodes.filter((_, i) => stopped[i] === 1);
  }

  // What an outcome by `writer` needs to land (see OutcomeWriter): the
  // Node's processing lock held by that run, or free and, after a released
  // run, not taken by a later one since.
  private lockGuards(
    launch: string,
    node: string,
    writer: OutcomeWriter
  ): Guard[] {
    const lock = NODE_PROCESSING_LOCK(launch, node);
    if (writer !== null && typeof writer === "object") {
      return [
        { key: lock, value: null },
        { key: NODE_LAST_RUN(launch, node), value: writer.released },
      ];
    }
    return [{ key: lock, value: writer as string | null }];
  }

  // writes a Node's status unless the Launch was interrupted (stopped wins)
  private setStatus(launch: string, node: string, status: string): Command {
    return {
      op: "setUnless",
      key: NODE_STATUS(launch, node),
      value: status,
      ttl: launchExpired(),
      unless: LAUNCH_INTERRUPTED(launch),
    };
  }

  /** When the Launch was interrupted, or null while it is not. */
  async interruptedAt(launch: string): Promise<Date | null> {
    const at = await this.one<string | null>({
      op: "get",
      key: LAUNCH_INTERRUPTED(launch),
    });
    return at === null ? null : new Date(at);
  }

  /**
   * Why the Launch was interrupted; null while it is not, and for one
   * interrupted before causes were kept.
   */
  async interruptCause(launch: string): Promise<InterruptCause | null> {
    return toInterruptCause(
      await this.one<string | null>({
        op: "get",
        key: LAUNCH_INTERRUPT_CAUSE(launch),
      })
    );
  }

  /**
   * Tells the Launch is alive; the sign lasts LAUNCH_HEARTBEAT_EXPIRED, and
   * the Launch stays active for LAUNCH_ACTIVE_WINDOW.
   */
  async beat(launch: string, at = new Date()): Promise<void> {
    await this.store.exec(this.beatFor(launch, at, LAUNCH_HEARTBEAT_EXPIRED));
  }

  /**
   * Tells a Launch waiting for its turn in its scope is alive; the sign lasts
   * LAUNCH_WAITING_HEARTBEAT_EXPIRED, longer than the slow re-check of a
   * waiting Launch (ADR 0031).
   */
  async beatWaiting(launch: string, at = new Date()): Promise<void> {
    await this.store.exec(
      this.beatFor(launch, at, LAUNCH_WAITING_HEARTBEAT_EXPIRED)
    );
  }

  private beatFor(launch: string, at: Date, ttl: number): Command[] {
    return [
      {
        op: "set",
        key: LAUNCH_HEARTBEAT(launch),
        value: at.toISOString(),
        ttl,
      },
      this.activeAfter(launch, at.getTime()),
    ];
  }

  /**
   * Marks a waiting Launch as woken: its turn in its scope may have come. The
   * mark lasts LAUNCH_WOKEN_EXPIRED; its run_launch pass takes it (ADR 0031).
   */
  async wake(launch: string): Promise<void> {
    await this.one({
      op: "set",
      key: LAUNCH_WOKEN(launch),
      value: "1",
      ttl: LAUNCH_WOKEN_EXPIRED,
    });
  }

  /** Takes the mark of a woken Launch: true when it was woken. */
  async takeWake(launch: string): Promise<boolean> {
    return (
      (await this.one<number>({ op: "del", key: LAUNCH_WOKEN(launch) })) === 1
    );
  }

  /**
   * A job of the Launch's Node is planned, due at `dueAt` (ms): the Launch
   * stays active until LAUNCH_ACTIVE_WINDOW after it. The last sign written
   * wins, even when it is earlier than one before.
   */
  async planned(
    launch: string,
    dueAt = Date.now(),
    // a new job, which joins the Launch's planned jobs
    job?: string
  ): Promise<void> {
    await this.store.exec([
      this.activeAfter(launch, dueAt),
      ...(job === undefined ? [] : this.listJobs(launch, [job])),
    ]);
  }

  // The jobs join the Launch's list of planned jobs: before they are queued,
  // so a job that is lost in between stays listed (ADR 0035).
  private listJobs(launch: string, jobs: string[]): Command[] {
    if (jobs.length === 0) {
      return [];
    }
    const key = LAUNCH_PLANNED_JOBS(launch);
    return [
      ...jobs.map((member): Command => ({ op: "sAdd", key, member })),
      { op: "expire", key, ttl: launchExpired() },
    ];
  }

  /**
   * The Launch is kicked with these jobs of its first Nodes: from now on its
   * planned jobs are listed, so that it can end when none is left (ADR 0035).
   * All of them are listed before any is queued: the first one may end before
   * the last one is planned.
   */
  async kicked(launch: string, jobs: string[]): Promise<void> {
    await this.store.exec(this.listJobs(launch, [JOBS_LISTED, ...jobs]));
  }

  /**
   * A node job of the Launch has ended and will not run again: it leaves the
   * list of planned jobs. Answers whether nothing is left to run and the
   * Launch has not ended yet. The removal and the check are one step, so the
   * last job to end sees it.
   */
  async jobEnded(launch: string, job: string): Promise<boolean> {
    const key = LAUNCH_PLANNED_JOBS(launch);
    const [, left, interrupted, recorded] = await this.store.exec([
      { op: "sRem", key, member: job },
      { op: "sMembers", key },
      { op: "exists", key: LAUNCH_INTERRUPTED(launch) },
      { op: "exists", key: LAUNCH_RUN_RECORDED(launch) },
    ]);
    return (
      this.nothingListed(left as string[]) &&
      interrupted === 0 &&
      recorded === 0
    );
  }

  /**
   * Whether the Launch has nothing left to run: its jobs are listed and every
   * one has ended. False for a Launch kicked before jobs were listed.
   */
  async nothingLeft(launch: string): Promise<boolean> {
    return this.nothingListed(
      await this.one<string[]>({
        op: "sMembers",
        key: LAUNCH_PLANNED_JOBS(launch),
      })
    );
  }

  private nothingListed(jobs: string[] | null): boolean {
    return jobs?.length === 1 && jobs[0] === JOBS_LISTED;
  }

  /**
   * Claims the run of a Launch with nothing left to run (ADR 0035), with
   * `message` as its error, with no Node, when it has one. In one step and
   * only while the Launch has not ended; answers whether it did.
   */
  async claimEnd(
    launch: string,
    status: LaunchRunStatus,
    message: string | null = null
  ): Promise<boolean> {
    const replies = await this.store.execIf(this.notEnded(launch), [
      ...(message === null ? [] : this.launchError(launch, message)),
      ...this.unindexRunning(launch),
      ...this.unindexUnstarted(launch),
      this.claimRun(launch, status),
    ]);
    return replies !== null;
  }

  // an error of the Launch itself, with no Node
  private launchError(launch: string, message: string): Command[] {
    const errors = PIPELINE_ERRORS(launch);
    const failures = PIPELINE_FAILURES(launch);
    return [
      { op: "rPush", key: errors, values: [message] },
      { op: "expire", key: errors, ttl: launchExpired() },
      {
        op: "rPush",
        key: failures,
        values: [JSON.stringify({ node: "", message, kind: "app" })],
      },
      { op: "expire", key: failures, ttl: launchExpired() },
    ];
  }

  // records the run in a batch guarded by its absence: it writes a guard's
  // key, so it goes last, once the rest has landed
  private claimRun(launch: string, status: LaunchRunStatus): Command {
    return {
      op: "set",
      key: LAUNCH_RUN_RECORDED(launch),
      value: status,
      ttl: launchExpired(),
      nx: true,
    };
  }

  /**
   * What the live state tells about each of these Launches, read in one
   * batch.
   */
  async activity(launches: string[]): Promise<Map<string, LaunchActivity>> {
    if (launches.length === 0) {
      return new Map();
    }
    const READS = 6;
    const replies = await this.store.exec(
      launches.flatMap((id): Command[] => [
        { op: "get", key: LAUNCH_RUN_RECORDED(id) },
        { op: "get", key: LAUNCH_ACTIVE_UNTIL(id) },
        { op: "exists", key: LAUNCH_INTERRUPTED(id) },
        { op: "exists", key: LAUNCH_HEARTBEAT(id) },
        { op: "exists", key: LAUNCH(id) },
        { op: "get", key: LAUNCH_INTERRUPT_CAUSE(id) },
      ])
    );
    return new Map(
      launches.map((id, i) => {
        const [recorded, activeUntil, interrupted, heartbeat, live, cause] =
          replies.slice(i * READS, (i + 1) * READS);
        return [
          id,
          {
            recorded: (recorded as LaunchRunStatus | null) ?? null,
            interrupted: interrupted === 1,
            interruptCause: toInterruptCause(cause),
            activeUntil: activeUntil === null ? null : Number(activeUntil),
            heartbeat: heartbeat === 1,
            live: live === 1,
          },
        ];
      })
    );
  }

  /**
   * Shortens every key of an archived Launch to the grace period (ADR 0025),
   * in one batch. Keys written later get their safety TTL again; the
   * heartbeat and processing locks keep their own short ones.
   */
  async archived(
    launch: Launch,
    ttl: number = LAUNCH_ARCHIVED_GRACE
  ): Promise<void> {
    const id = launch._id;
    const nodes = [...launch.pipeline.nodes.entries()];
    const jobs = await Promise.all(nodes.map(([node]) => this.jobs(id, node)));
    const keys = [
      LAUNCH(id),
      LAUNCH_INTERRUPTED(id),
      LAUNCH_INTERRUPT_CAUSE(id),
      LAUNCH_RUN_RECORDED(id),
      LAUNCH_ACTIVE_UNTIL(id),
      LAUNCH_PLANNED_JOBS(id),
      PIPELINE_ERRORS(id),
      PIPELINE_FAILURES(id),
      PIPELINE_USER_ERRORS(id),
      ...[...(launch.pipeline.outputs?.keys() ?? [])].flatMap((key) => [
        PIPELINE_OUTPUT(id, key),
        PIPELINE_OUTPUT_DATA(id, key),
      ]),
      ...nodes.flatMap(([node, definition], i) => [
        ...[...(definition.inputs?.keys() ?? [])].map((input) =>
          NODE_INPUT(id, node, input)
        ),
        ...[
          NODE_LAST_RUN,
          NODE_PROCESSED_LOCK,
          NODE_OUTPUTS,
          NODE_STATE,
          NODE_CHILDREN,
          NODE_PROGRESS,
          NODE_STATUS,
          NODE_LOGS,
          NODE_LOGS_DROPPED,
          NODE_JOBS,
          NODE_FLOWS,
          NODE_REPEAT_JOB,
          NODE_EXECUTION,
        ].map((key) => key(id, node)),
        ...jobs[i].map((job) => NODE_JOB_DUE(id, node, job)),
      ]),
    ];
    await this.store.exec([
      ...keys.map((key): Command => ({ op: "expire", key, ttl })),
      ...this.unindexUnstarted(id),
    ]);
  }

  /**
   * The work a Launch still has: whether a Node holds its processing lock,
   * and the latest due time of its Nodes' delayed jobs (retries and repeats,
   * ms; null when none). Unlike active-until, which the last sign
   * overwrites, a due time stays until its job is gone.
   */
  async pendingWork(
    launch: Launch
  ): Promise<{ locked: boolean; lastDue: number | null }> {
    const id = launch._id;
    const nodes = [...launch.pipeline.nodes.keys()];
    const jobs = await Promise.all(nodes.map((node) => this.jobs(id, node)));
    const replies = (await this.store.exec([
      ...nodes.map(
        (node): Command => ({ op: "get", key: NODE_PROCESSING_LOCK(id, node) })
      ),
      ...nodes.flatMap((node, i): Command[] =>
        jobs[i].map((job) => ({ op: "get", key: NODE_JOB_DUE(id, node, job) }))
      ),
    ])) as (string | null)[];
    const dues = replies
      .slice(nodes.length)
      .flatMap((due) => (due === null ? [] : [Number(due)]));
    return {
      locked: replies.slice(0, nodes.length).some((lock) => lock !== null),
      lastDue: dues.length > 0 ? Math.max(...dues) : null,
    };
  }

  /**
   * Ends a Launch found abandoned (ADR 0025): `message` as its last error,
   * with no Node, and its run claimed as `error`, in one step and only while
   * its run is not recorded, it is not interrupted, it has no heartbeat and
   * no Node holds its processing lock (`nodes`: the Launch's Nodes). A Node
   * that starts later finds the Launch ended, as after any first outcome.
   * Answers whether it was ended; a Launch that ended or showed a sign of
   * life meanwhile keeps its outcome and gets no error.
   */
  async abandoned(
    launch: string,
    nodes: string[],
    message: string
  ): Promise<boolean> {
    const replies = await this.store.execIf(
      [
        ...this.notEnded(launch),
        { key: LAUNCH_HEARTBEAT(launch), value: null },
        ...nodes.map((node) => ({
          key: NODE_PROCESSING_LOCK(launch, node),
          value: null,
        })),
      ],
      [
        ...this.launchError(launch, message),
        ...this.unindexRunning(launch),
        this.claimRun(launch, "error"),
      ]
    );
    return replies !== null;
  }

  /** The time of the Launch's last heartbeat while it is alive. */
  async heartbeat(launch: string): Promise<string | null> {
    return this.one({ op: "get", key: LAUNCH_HEARTBEAT(launch) });
  }

  /**
   * The first `count + 1` Launches in a concurrency scope (`waiting`) and
   * those of them that keep their place, in order (`live`). A started Launch
   * keeps it until it ends, however long its Nodes wait; a Launch that has not
   * started keeps it by its heartbeat. The others leave the scope, counted in
   * `dropped`: `ended` ones are over (interrupted, run recorded or their state
   * expired) without having left it, `lapsed` ones lost their heartbeat
   * before they started. `unstarted` holds the live ones still waiting to
   * start, the ones a freed slot wakes (ADR 0031).
   */
  async scopeQueue(
    scope: string,
    count: number
  ): Promise<{
    waiting: number;
    live: string[];
    unstarted: Set<string>;
    dropped: ScopeDrops;
  }> {
    const queue =
      (await this.one<string[]>({
        op: "lRange",
        key: scope,
        start: 0,
        stop: count,
      })) ?? [];
    if (queue.length === 0) {
      await this.scopeActive(scope, false);
      return {
        waiting: 0,
        live: [],
        unstarted: new Set(),
        dropped: { ended: 0, lapsed: 0 },
      };
    }
    const CHECKS = OVER_CHECKS + 2;
    const checks = await this.store.exec(
      queue.flatMap((id): Command[] => [
        ...this.overChecks(id),
        { op: "zScore", key: RUNNING_LAUNCHES, member: id },
        { op: "exists", key: LAUNCH_HEARTBEAT(id) },
      ])
    );
    const unstarted = new Set<string>();
    const place = queue.map((id, i): "live" | keyof ScopeDrops => {
      const at = i * CHECKS;
      if (isOver(checks, at)) {
        return "ended";
      }
      const started = checks[at + OVER_CHECKS] !== null;
      const beating = checks[at + OVER_CHECKS + 1] === 1;
      if (!started && beating) {
        unstarted.add(id);
      }
      return started || beating ? "live" : "lapsed";
    });
    const dead = queue.flatMap((id, i) => {
      const reason = place[i];
      return reason === "live" ? [] : [{ id, reason }];
    });
    // a drop counts once, for the read whose removal took it
    const dropped: ScopeDrops = { ended: 0, lapsed: 0 };
    if (dead.length > 0) {
      const replies = await this.store.exec([
        ...dead.map(
          ({ id }): Command => ({
            op: "lRem",
            key: scope,
            value: id,
          })
        ),
        { op: "exists", key: scope },
      ]);
      dead.forEach(({ reason }, i) => {
        dropped[reason] += replies[i] as number;
      });
      await this.scopeActive(scope, replies[replies.length - 1] === 1);
    } else {
      await this.scopeActive(scope, true);
    }
    return {
      waiting: queue.length,
      live: queue.filter((_, i) => place[i] === "live"),
      unstarted,
      dropped,
    };
  }

  // the checks that tell a Launch is over, read by `isOver`: its state
  // expired, or it was interrupted or its run recorded
  private overChecks(launch: string): Command[] {
    return [
      { op: "exists", key: LAUNCH(launch) },
      { op: "exists", key: LAUNCH_INTERRUPTED(launch) },
      { op: "exists", key: LAUNCH_RUN_RECORDED(launch) },
    ];
  }

  /**
   * Queues a waiting Launch again at the end of its scope when the scope
   * dropped it, e.g. as dead while its heartbeat had lapsed. True when it
   * joined again; false when it is still queued, however far back, or has
   * ended meanwhile (interrupted, or its run recorded). The join is one
   * guarded step that removes any copy first, so two passes leave one, and
   * only the pass that found none answers true.
   */
  async rejoinScope(launch: string, scope: RunScope): Promise<boolean> {
    const at = await this.one<number | null>({
      op: "lPos",
      key: scope.id,
      value: launch,
    });
    if (at !== null) {
      return false;
    }
    const replies = await this.store.execIf(this.notEnded(launch), [
      { op: "lRem", key: scope.id, value: launch },
      // a Launch joining again never sets the limit: it is not newer
      ...this.joinScope({ _id: launch, scope }, false),
    ]);
    return replies !== null && replies[0] === 0;
  }

  /** Whether the Launch has ended: interrupted, or its run recorded. */
  async hasEnded(launch: string): Promise<boolean> {
    const [interrupted, recorded] = await this.store.exec([
      { op: "exists", key: LAUNCH_INTERRUPTED(launch) },
      { op: "exists", key: LAUNCH_RUN_RECORDED(launch) },
    ]);
    return interrupted === 1 || recorded === 1;
  }

  // guards: the Launch is neither interrupted nor recorded
  private notEnded(launch: string): Guard[] {
    return [
      { key: LAUNCH_INTERRUPTED(launch), value: null },
      { key: LAUNCH_RUN_RECORDED(launch), value: null },
    ];
  }

  /**
   * The Launch leaves its scope, which is no longer active once empty.
   * Answers whether it was in it.
   */
  async leaveScope(scope: string, launch: string): Promise<boolean> {
    const [removed, left] = await this.store.exec([
      { op: "lRem", key: scope, value: launch },
      { op: "exists", key: scope },
    ]);
    if (left === 0) {
      await this.scopeActive(scope, false);
    }
    return (removed as number) > 0;
  }

  // Marks the scope active while its list has Launches, and forgets its
  // limit once it is empty. The check and the mark are not atomic: a Launch
  // joining in between can leave its scope unmarked, until the next look at
  // the queue (a Launch leaving, or a waiting one's own look, at least every
  // minute; ADR 0031) marks it again; a limit lost so is the fallback of each
  // Launch's own until the next new Launch sets it (ADR 0032). A look never
  // sets the limit: only a new Launch does.
  private async scopeActive(scope: string, active: boolean): Promise<void> {
    await this.store.exec(
      active
        ? [{ op: "sAdd", key: ACTIVE_SCOPES, member: scope }]
        : [
            { op: "sRem", key: ACTIVE_SCOPES, member: scope },
            { op: "hDel", key: SCOPES_MAX_CONCURRENT, field: scope },
          ]
    );
  }

  /**
   * The started Launches that have not finished, oldest first. A Launch
   * that is over leaves the index here: its state expired (its finish was
   * missed), or it was interrupted or its run recorded before a late start
   * indexed it again.
   */
  async running(): Promise<RunningLaunch[]> {
    const [indexed, infos] = (await this.store.exec([
      { op: "zRangeWithScores", key: RUNNING_LAUNCHES },
      { op: "hGetAll", key: RUNNING_LAUNCHES_INFO },
    ])) as [{ value: string; score: number }[], Record<string, string>];
    if (!indexed?.length) {
      return [];
    }

    const CHECKS = OVER_CHECKS + 2;
    const checks = await this.store.exec(
      indexed.flatMap(({ value }): Command[] => [
        ...this.overChecks(value),
        { op: "exists", key: LAUNCH_HEARTBEAT(value) },
        { op: "get", key: LAUNCH_ACTIVE_UNTIL(value) },
      ])
    );
    const over = (i: number) => isOver(checks, i * CHECKS);
    const gone = indexed.filter((_, i) => over(i));
    if (gone.length > 0) {
      await this.store.exec(
        gone.flatMap(({ value }) => this.unindexRunning(value))
      );
    }

    return indexed.flatMap(({ value, score }, i) => {
      if (over(i)) {
        return [];
      }
      const info = (
        infos?.[value] ? JSON.parse(infos[value]) : {}
      ) as Partial<RunningInfo>;
      const activeUntil = checks[i * CHECKS + OVER_CHECKS + 1] as string | null;
      return [
        {
          launch: value,
          startedAt: Number(score),
          activeUntil: activeUntil === null ? null : Number(activeUntil),
          heartbeat: checks[i * CHECKS + OVER_CHECKS] === 1,
          project: info.project ?? null,
          projectTitle: info.projectTitle ?? null,
          pipeline: info.pipeline ?? null,
        },
      ];
    });
  }

  /**
   * The scopes that have Launches, with how many live ones wait to start: in
   * the scope's list, not running, with a heartbeat.
   */
  async activeScopes(): Promise<ActiveScope[]> {
    const [scopes, limits, indexed] = (await this.store.exec([
      { op: "sMembers", key: ACTIVE_SCOPES },
      { op: "hGetAll", key: SCOPES_MAX_CONCURRENT },
      { op: "zRangeWithScores", key: RUNNING_LAUNCHES },
    ])) as [string[], Record<string, string>, { value: string }[]];
    if (!scopes?.length) {
      return [];
    }

    const lists = (await this.store.exec(
      scopes.map(
        (scope): Command => ({
          op: "lRange",
          key: scope,
          start: 0,
          stop: -1,
        })
      )
    )) as string[][];
    const running = new Set((indexed ?? []).map(({ value }) => value));
    const queued = lists.map((list) =>
      (list ?? []).filter((id) => !running.has(id))
    );
    const ids = queued.flat();
    const heartbeats =
      ids.length > 0
        ? await this.store.exec(
            ids.map(
              (id): Command => ({
                op: "exists",
                key: LAUNCH_HEARTBEAT(id),
              })
            )
          )
        : [];
    const live = new Set(ids.filter((_, i) => heartbeats[i] === 1));

    return scopes.map((scope, i) => {
      const limit = limits?.[scope];
      return {
        scope,
        // 0 is unlimited
        maxConcurrent:
          limit === undefined || !(Number(limit) > 0) ? null : Number(limit),
        waiting: queued[i].filter((id) => live.has(id)).length,
        launches: lists[i] ?? [],
      };
    });
  }

  /**
   * The Launches no Node of which has started yet, scoped or not, with when
   * they were launched. A Launch that is over leaves the indexes here:
   * interrupted, its run recorded or its state expired before a Node started.
   */
  async unstarted(): Promise<UnstartedLaunch[]> {
    const [scoped, unscoped] = (await this.store.exec([
      { op: "hGetAll", key: UNSTARTED_LAUNCHES },
      { op: "hGetAll", key: UNSTARTED_UNSCOPED_LAUNCHES },
    ])) as (Record<string, string> | null)[];
    const indexed = [
      ...Object.entries(scoped ?? {}).map(([launch, at]) => ({
        launch,
        launchedAt: Number(at),
        scoped: true,
      })),
      ...Object.entries(unscoped ?? {}).map(([launch, at]) => ({
        launch,
        launchedAt: Number(at),
        scoped: false,
      })),
    ];
    if (indexed.length === 0) {
      return [];
    }

    const checks = await this.store.exec(
      indexed.flatMap(({ launch }) => this.overChecks(launch))
    );
    const over = (i: number) => isOver(checks, i * OVER_CHECKS);
    const gone = indexed.filter((_, i) => over(i));
    if (gone.length > 0) {
      await this.store.exec(
        gone.map(
          ({ launch, scoped }): Command => ({
            op: "hDel",
            key: scoped ? UNSTARTED_LAUNCHES : UNSTARTED_UNSCOPED_LAUNCHES,
            field: launch,
          })
        )
      );
    }
    return indexed.filter((_, i) => !over(i));
  }

  /** The pipeline outputs that have a value, decoded by their type. */
  async outputs(launch: Launch): Promise<Map<string, Primitive>> {
    const keys = [...(launch.pipeline.outputs?.keys() ?? [])];
    const values = (await this.store.exec(
      keys.map((key) => ({ op: "get", key: PIPELINE_OUTPUT(launch._id, key) }))
    )) as (string | null)[];
    const outputs = new Map<string, Primitive>();
    keys.forEach((key, i) => {
      if (values[i] !== null) {
        const { type } = launch.pipeline.outputs.get(key);
        outputs.set(key, fromRedisValue(type, values[i]));
      }
    });
    return outputs;
  }

  /** One pipeline output's value, or undefined while it has none. */
  async output(launch: Launch, key: string): Promise<Primitive | undefined> {
    const value = await this.one<string | null>({
      op: "get",
      key: PIPELINE_OUTPUT(launch._id, key),
    });
    return value === null
      ? undefined
      : fromRedisValue(launch.pipeline.outputs.get(key).type, value);
  }

  /** Stores the data shown for a pipeline output (plain, with its type). */
  async setOutputData(
    launch: string,
    key: string,
    data: object
  ): Promise<void> {
    await this.one(this.setJson(PIPELINE_OUTPUT_DATA(launch, key), data));
  }

  async outputData(launch: Launch): Promise<Map<string, object>> {
    const keys = [...(launch.pipeline.outputs?.keys() ?? [])];
    const values = (await this.store.exec(
      keys.map((key) => ({
        op: "get",
        key: PIPELINE_OUTPUT_DATA(launch._id, key),
      }))
    )) as (string | null)[];
    const data = new Map<string, object>();
    keys.forEach((key, i) => {
      if (values[i] !== null) {
        data.set(key, JSON.parse(values[i]) as object);
      }
    });
    return data;
  }

  /** The Launch's errors, a fatal one first. */
  async errors(launch: string): Promise<string[]> {
    return (
      (await this.one<string[]>({
        op: "lRange",
        key: PIPELINE_ERRORS(launch),
        start: 0,
        stop: -1,
      })) ?? []
    );
  }

  /** The Launch's errors with their Nodes, in the order of `errors`. */
  async failures(launch: string): Promise<LaunchFailure[]> {
    const values =
      (await this.one<string[]>({
        op: "lRange",
        key: PIPELINE_FAILURES(launch),
        start: 0,
        stop: -1,
      })) ?? [];
    return values.map((value) =>
      toInstance(JSON.parse(value) as object, LaunchFailure)
    );
  }

  /**
   * The Launch's errors and its errors with their Nodes, read together, so
   * the two lists match one to one.
   */
  async errorsWithFailures(
    launch: string
  ): Promise<{ errors: string[]; failures: LaunchFailure[] }> {
    const [errors, failures] = (await this.store.exec([
      { op: "lRange", key: PIPELINE_ERRORS(launch), start: 0, stop: -1 },
      { op: "lRange", key: PIPELINE_FAILURES(launch), start: 0, stop: -1 },
    ])) as [string[] | null, string[] | null];
    return this.toErrors(errors, failures);
  }

  /**
   * Whether the Launch failed only by user errors: it has errors, and every
   * one of them is a user error.
   */
  async failedByUser(launch: string): Promise<boolean> {
    const [errors, users] = (await this.store.exec([
      { op: "lRange", key: PIPELINE_ERRORS(launch), start: 0, stop: -1 },
      { op: "get", key: PIPELINE_USER_ERRORS(launch) },
    ])) as [string[] | null, string | null];
    const count = errors?.length ?? 0;
    return count > 0 && Number(users ?? 0) >= count;
  }

  /**
   * What tells how the Launch ended, read in one step; null once its live
   * state expired. `endedAs` (launch-outcome) makes the status of it. A
   * finished Launch may still hold a Node's processing lock for a moment: the
   * run that completed the Node releases it only after planning the Nodes
   * that follow.
   */
  async endSigns(launch: Launch): Promise<LiveEndSigns | null> {
    const id = launch._id;
    const [live, recorded, at, cause, errors, failures, ...outputs] =
      (await this.store.exec([
        { op: "exists", key: LAUNCH(id) },
        { op: "get", key: LAUNCH_RUN_RECORDED(id) },
        { op: "get", key: LAUNCH_INTERRUPTED(id) },
        { op: "get", key: LAUNCH_INTERRUPT_CAUSE(id) },
        { op: "lRange", key: PIPELINE_ERRORS(id), start: 0, stop: -1 },
        { op: "lRange", key: PIPELINE_FAILURES(id), start: 0, stop: -1 },
        ...requiredOutputs(launch).map(
          (key): Command => ({ op: "exists", key: PIPELINE_OUTPUT(id, key) })
        ),
      ])) as [
        number,
        LaunchRunStatus | null,
        string | null,
        string | null,
        string[] | null,
        string[] | null,
        ...number[],
      ];
    if (live !== 1) {
      return null;
    }
    return {
      recorded: recorded ?? null,
      outputsSet: outputs.length > 0 && outputs.every((set) => set === 1),
      interruptedAt: at === null ? null : new Date(at),
      interruptCause: toInterruptCause(cause),
      ...this.toErrors(errors, failures),
    };
  }

  private toErrors(errors: string[] | null, failures: string[] | null) {
    return {
      errors: errors ?? [],
      failures: (failures ?? []).map((value) =>
        toInstance(JSON.parse(value) as object, LaunchFailure)
      ),
    };
  }

  /**
   * Marks the Launch's run as recorded with this status. Only the first call
   * wins: it returns true, every later one false. The Launch has finished
   * either way and leaves the index of running Launches.
   */
  async markRunRecorded(
    launch: string,
    status: LaunchRunStatus
  ): Promise<boolean> {
    const [reply] = await this.store.exec([
      {
        op: "set",
        key: LAUNCH_RUN_RECORDED(launch),
        value: status,
        ttl: launchExpired(),
        nx: true,
      },
      // whatever the outcome, the Launch has finished
      ...this.unindexRunning(launch),
    ]);
    return reply === "OK";
  }

  // ---- Node

  /** Remembers a queue job that ran the Node. */
  async addJob(launch: string, node: string, job: string): Promise<void> {
    const key = NODE_JOBS(launch, node);
    await this.store.exec([
      { op: "sAdd", key, member: job },
      { op: "expire", key, ttl: launchExpired() },
    ]);
  }

  async jobs(launch: string, node: string): Promise<string[]> {
    return this.one({ op: "sMembers", key: NODE_JOBS(launch, node) });
  }

  /** Whether the Node is done and must not run again before a rerun. */
  async isProcessed(launch: string, node: string): Promise<boolean> {
    return !!(await this.one({
      op: "get",
      key: NODE_PROCESSED_LOCK(launch, node),
    }));
  }

  /** Whether a run of the Node holds its processing lock right now. */
  async isProcessing(launch: string, node: string): Promise<boolean> {
    return !!(await this.one({
      op: "get",
      key: NODE_PROCESSING_LOCK(launch, node),
    }));
  }

  async isFlowDone(launch: string, node: string, flow: string) {
    return !!(await this.one({
      op: "sIsMember",
      key: NODE_FLOWS(launch, node),
      member: flow,
    }));
  }

  /** The Node's inputs that have a value, decoded by their type. */
  async inputs(
    launch: string,
    node: string,
    config: Map<string, NodeInput>
  ): Promise<{ [key: string]: Primitive }> {
    const keys = [...config.keys()];
    const values = (await this.store.exec(
      keys.map((key) => ({ op: "get", key: NODE_INPUT(launch, node, key) }))
    )) as (string | null)[];
    const inputs: { [key: string]: Primitive } = {};
    keys.forEach((key, i) => {
      const value =
        values[i] !== null
          ? fromRedisValue(config.get(key).type, values[i])
          : null;
      if (value !== null) {
        inputs[key] = value;
      }
    });
    return inputs;
  }

  /** The state a repeating Node keeps between its runs. */
  async state(launch: string, node: string): Promise<object | null> {
    return this.readJson(NODE_STATE(launch, node));
  }

  async status(launch: string, node: string): Promise<object | null> {
    return this.readJson(NODE_STATUS(launch, node));
  }

  async progress(launch: string, node: string): Promise<object | null> {
    return this.readJson(NODE_PROGRESS(launch, node));
  }

  /**
   * The status and the progress of each of these Nodes, read in one batch
   * (readJson would take a round trip per key); null where a Node has none.
   */
  async nodesProgress(
    launch: string,
    nodes: string[]
  ): Promise<
    Map<string, { status: NodeStatus | null; progress: NodeProgress | null }>
  > {
    const replies = (await this.store.exec(
      nodes.flatMap((node): Command[] => [
        { op: "get", key: NODE_STATUS(launch, node) },
        { op: "get", key: NODE_PROGRESS(launch, node) },
      ])
    )) as (string | null)[];
    const parse = <T>(json: string | null, type: new () => T): T | null => {
      const plain = this.parseJson(json);
      return plain ? toInstance(plain, type) : null;
    };
    return new Map(
      nodes.map((node, i) => [
        node,
        {
          status: parse(replies[i * 2], NodeStatus),
          progress: parse(replies[i * 2 + 1], NodeProgress),
        },
      ])
    );
  }

  /** The Node's last converted outputs. */
  async nodeOutputs(
    launch: string,
    node: string
  ): Promise<{ [key: string]: Primitive } | null> {
    return (await this.readJson(NODE_OUTPUTS(launch, node))) as {
      [key: string]: Primitive;
    } | null;
  }

  /** When a delayed or retried job of the Node was due, in ms. */
  async dueAt(launch: string, node: string, job: string) {
    const due = await this.one<string | null>({
      op: "get",
      key: NODE_JOB_DUE(launch, node, job),
    });
    return due ? Number(due) : null;
  }

  /** The Child Launches the Node started, by the key its script gave each. */
  async children(
    launch: string,
    node: string
  ): Promise<Record<string, string> | null> {
    return (await this.readJson(NODE_CHILDREN(launch, node))) as Record<
      string,
      string
    > | null;
  }

  async setChildren(
    launch: string,
    node: string,
    children: Record<string, string>
  ): Promise<void> {
    await this.one(this.setJson(NODE_CHILDREN(launch, node), children));
  }

  /**
   * The queue job `job` starts running the Node as `owner` (a token of its
   * own run): it takes the Node's processing lock unless another run holds
   * it or the Node repeats from another job (see the class), and only then
   * marks the Node running. Says which of these it was.
   */
  async nodeStarted(
    launch: string,
    node: string,
    owner: string,
    job: string | null = null
  ): Promise<NodeStart> {
    const key = NODE_PROCESSING_LOCK(launch, node);
    const repeat = NODE_REPEAT_JOB(launch, node);
    let holder: string | null = null;
    // the lock is taken only while the repeat record read before still holds
    // (a guard checked in one step with the take); the record changes only
    // when a run of the Node ends, so a retry of the loop is rare
    for (;;) {
      const [repeatJob, held] = (await this.store.exec([
        { op: "get", key: repeat },
        { op: "get", key },
      ])) as (string | null)[];
      if (repeatJob !== null && repeatJob !== job) {
        // a run in flight may still complete the Node: the job waits for it
        // like for any other run, and meets the repeat afterwards
        return held !== null ? { holder: held } : { repeatJob };
      }
      // taking the lock and reading who holds it are one step; the status is
      // written after it, by the winner only (a MULTI cannot branch on a
      // reply)
      const replies = await this.store.execIf(
        [{ key: repeat, value: repeatJob }],
        [
          {
            op: "set",
            key,
            value: owner,
            ttl: NODE_PROCESSING_TIMEOUT,
            nx: true,
          },
          { op: "get", key },
        ]
      );
      if (replies !== null) {
        holder = replies[1] as string;
        break;
      }
    }
    if (holder === owner) {
      await this.store.exec([
        this.setStatus(launch, node, RUNNING),
        // a Node of the Launch started: it is no longer stuck before its start
        ...this.unindexUnstarted(launch),
        // a failure of an earlier run reported later does not land now
        {
          op: "set",
          key: NODE_LAST_RUN(launch, node),
          value: owner,
          ttl: launchExpired(),
        },
      ]);
      return { started: true };
    }
    return { holder };
  }

  /**
   * The run `owner` of the Node is alive: the Launch beats (see `beat`), and
   * the Node's processing lock lasts another NODE_PROCESSING_TIMEOUT while
   * this run still owns it. Returns whether it does.
   */
  async nodeBeats(
    launch: string,
    node: string,
    owner: string,
    at = new Date()
  ): Promise<boolean> {
    const [, , extended] = await this.store.exec([
      {
        op: "set",
        key: LAUNCH_HEARTBEAT(launch),
        value: at.toISOString(),
        ttl: LAUNCH_HEARTBEAT_EXPIRED,
      },
      this.activeAfter(launch, at.getTime()),
      {
        op: "replace",
        key: NODE_PROCESSING_LOCK(launch, node),
        from: owner,
        value: owner,
        ttl: NODE_PROCESSING_TIMEOUT,
      },
    ]);
    return extended === 1;
  }

  /** Whether the run `owner` still holds the Node's processing lock. */
  async isHeldBy(launch: string, node: string, owner: string) {
    const holder = await this.one<string | null>({
      op: "get",
      key: NODE_PROCESSING_LOCK(launch, node),
    });
    return holder === owner;
  }

  /**
   * The run `owner` of the Node has ended, whatever its outcome: it releases
   * the processing lock if it still holds it, never another run's.
   */
  async nodeStopped(launch: string, node: string, owner: string) {
    await this.one({
      op: "delIf",
      key: NODE_PROCESSING_LOCK(launch, node),
      value: owner,
    });
  }

  /**
   * The Node runs again later from this job, keeping its state; until then
   * no other job runs it (see the class). The Launch stays active until
   * LAUNCH_ACTIVE_WINDOW after the job is due. Written
   * only while the run `owner` holds the processing lock (see the class);
   * says whether it was.
   */
  async nodeRepeats(
    launch: string,
    node: string,
    job: string,
    {
      dueAt,
      state,
      progress,
    }: { dueAt: number; state?: object; progress?: object },
    owner: string | null
  ): Promise<boolean> {
    const replies = await this.store.execIf(
      this.lockGuards(launch, node, owner),
      [
        ...(state ? [this.setJson(NODE_STATE(launch, node), state)] : []),
        ...(progress
          ? [this.setJson(NODE_PROGRESS(launch, node), progress)]
          : []),
        {
          op: "set",
          key: NODE_JOB_DUE(launch, node, job),
          value: String(dueAt),
          ttl: launchExpired(),
        },
        {
          op: "set",
          key: NODE_REPEAT_JOB(launch, node),
          value: job,
          ttl: launchExpired(),
        },
        this.activeAfter(launch, dueAt),
      ]
    );
    return replies !== null;
  }

  /** The queue job the Node repeats from, or null when it does not repeat. */
  async repeatJob(launch: string, node: string): Promise<string | null> {
    return this.one({ op: "get", key: NODE_REPEAT_JOB(launch, node) });
  }

  /**
   * The job `from` that the Node repeats from planned the retry `to` instead
   * of running it again: the Node repeats from the retry now. Nothing changes
   * when it repeats from another job.
   */
  async passRepeat(
    launch: string,
    node: string,
    from: string,
    to: string
  ): Promise<void> {
    await this.one({
      op: "replace",
      key: NODE_REPEAT_JOB(launch, node),
      from,
      value: to,
      ttl: launchExpired(),
    });
  }

  /**
   * The job the Node repeats from ended without running it again and
   * planned no retry: the Node no longer repeats, so the next job runs it.
   * Nothing changes when it repeats from another job.
   */
  async repeatEnded(launch: string, node: string, job: string): Promise<void> {
    await this.one({
      op: "delIf",
      key: NODE_REPEAT_JOB(launch, node),
      value: job,
    });
  }

  /**
   * The Node is done: its outputs, the Flows it fills and the pipeline outputs
   * it gives are written at once, only while the run `owner` holds the
   * processing lock (see the class). Says whether they were (`applied`), and
   * whether this completion finished the Launch: it gave a pipeline output the
   * Launch waits for and now every one it waits for has a value.
   */
  async nodeCompleted(
    launch: Launch,
    node: string,
    completion: NodeCompletion,
    owner: string | null
  ): Promise<{ applied: boolean; finished: boolean }> {
    const { _id, pipeline } = launch;
    const {
      outputs,
      processed,
      resetInputs = [],
      inputs = [],
      flows = [],
      rerun = [],
      pipelineOutputs = {},
      jobs = [],
    } = completion;
    const given = Object.entries(pipelineOutputs);
    const required = given.length > 0 ? requiredOutputs(launch) : [];

    const commands: Command[] = [
      ...(outputs ? [this.setJson(NODE_OUTPUTS(_id, node), outputs)] : []),
      ...(processed
        ? [
            {
              op: "set",
              key: NODE_PROCESSED_LOCK(_id, node),
              value: LOCKED,
              ttl: launchExpired(),
            } as Command,
          ]
        : []),
      ...resetInputs.map(
        (input): Command => ({ op: "del", key: NODE_INPUT(_id, node, input) })
      ),
      this.setStatus(_id, node, statusJson("done")),
      // it repeats no more: the next job of the Node runs it
      { op: "del", key: NODE_REPEAT_JOB(_id, node) },
      ...inputs.map(
        ({ node: to, input, value }): Command => ({
          op: "set",
          key: NODE_INPUT(_id, to, input),
          value: toRedisValue(
            pipeline.nodes.get(to).inputs.get(input).type,
            value
          ),
          ttl: launchExpired(),
        })
      ),
      ...flows.flatMap(({ node: to, flow }): Command[] => [
        { op: "sAdd", key: NODE_FLOWS(_id, to), member: flow },
        { op: "expire", key: NODE_FLOWS(_id, to), ttl: launchExpired() },
      ]),
      ...rerun.flatMap((next): Command[] => [
        // a stopped Node keeps its status
        {
          op: "delUnless",
          key: NODE_STATUS(_id, next),
          unless: LAUNCH_INTERRUPTED(_id),
        },
        ...[NODE_STATE, NODE_CHILDREN, NODE_PROGRESS].map(
          (key): Command => ({ op: "del", key: key(_id, next) })
        ),
      ]),
      ...rerun.map(
        (next): Command => ({ op: "del", key: NODE_PROCESSED_LOCK(_id, next) })
      ),
      // the jobs that follow are listed with the completion that asks for
      // them: a worker that dies before it plans them loses no trace of them
      ...this.listJobs(_id, jobs),
      ...given.map(
        ([key, value]): Command => ({
          op: "set",
          key: PIPELINE_OUTPUT(_id, key),
          value: toRedisValue(pipeline.outputs.get(key).type, value),
          ttl: launchExpired(),
        })
      ),
      // read in the same batch, so two Nodes completing at once cannot both
      // miss the other's output
      ...required.map(
        (key): Command => ({ op: "exists", key: PIPELINE_OUTPUT(_id, key) })
      ),
    ];

    const replies = await this.store.execIf(
      this.lockGuards(_id, node, owner),
      commands
    );
    if (replies === null) {
      return { applied: false, finished: false };
    }
    if (given.length === 0) {
      return { applied: true, finished: false };
    }
    const exists = replies.slice(replies.length - required.length);
    const filled = new Set(required.filter((_, i) => exists[i] === 1));
    return {
      applied: true,
      finished:
        given.some(([key]) => required.includes(key)) &&
        isFinished(launch, filled),
    };
  }

  /**
   * The Node's attempt failed with this error. On a retry the Launch stays
   * active until LAUNCH_ACTIVE_WINDOW after the retry is due. Written only
   * as `writer` may (see OutcomeWriter and the class); says whether it was.
   */
  async nodeFailed(
    launch: string,
    node: string,
    error: string,
    failure: NodeFailure,
    writer: OutcomeWriter
  ): Promise<boolean> {
    const status = this.setStatus(launch, node, statusJson("error", error));
    const errors = PIPELINE_ERRORS(launch);
    const failures = PIPELINE_FAILURES(launch);
    // the error with its Node, pushed the same way as the error
    const failed = (
      op: "lPush" | "rPush",
      { child, cause }: FailureCause,
      kind: ErrorKind = "app"
    ): Command[] => [
      { op, key: errors, values: [error] },
      { op: "expire", key: errors, ttl: launchExpired() },
      {
        op,
        key: failures,
        values: [
          JSON.stringify({
            node,
            message: error,
            kind,
            ...(child !== undefined && { child }),
            ...(cause !== undefined && { cause }),
          }),
        ],
      },
      { op: "expire", key: failures, ttl: launchExpired() },
    ];
    // a Node whose repeating job fails for good repeats no more
    const repeatEnds = (job: string | undefined): Command[] =>
      job === undefined
        ? []
        : [{ op: "delIf", key: NODE_REPEAT_JOB(launch, node), value: job }];
    const effects: Command[] = (() => {
      switch (failure.outcome) {
        case "retry":
          return [
            {
              op: "set",
              key: NODE_JOB_DUE(launch, node, failure.job),
              value: String(failure.dueAt),
              ttl: launchExpired(),
            },
            this.activeAfter(launch, failure.dueAt),
          ];
        case "exhausted":
          return [...failed("rPush", failure), ...repeatEnds(failure.job)];
        case "fatal": {
          const users = PIPELINE_USER_ERRORS(launch);
          return [
            ...failed("lPush", failure, failure.user ? "user" : "app"),
            ...(failure.user
              ? ([
                  { op: "incrBy", key: users, by: 1 },
                  { op: "expire", key: users, ttl: launchExpired() },
                ] satisfies Command[])
              : []),
            ...repeatEnds(failure.job),
          ];
        }
      }
    })();
    const replies = await this.store.execIf(
      this.lockGuards(launch, node, writer),
      [status, ...effects]
    );
    return replies !== null;
  }

  /**
   * Appends Node Log lines and keeps only the newest NODE_LOGS_LIMIT, counting
   * the lines it drops.
   */
  async appendLogs(
    launch: string,
    node: string,
    lines: object[]
  ): Promise<void> {
    const key = NODE_LOGS(launch, node);
    const [length] = (await this.store.exec([
      { op: "rPush", key, values: lines.map((line) => JSON.stringify(line)) },
      { op: "expire", key, ttl: launchExpired() },
    ])) as [number];

    const overflow = length - NODE_LOGS_LIMIT;
    if (overflow > 0) {
      const dropped = NODE_LOGS_DROPPED(launch, node);
      await this.store.exec([
        { op: "lTrim", key, start: -NODE_LOGS_LIMIT, stop: -1 },
        { op: "incrBy", key: dropped, by: overflow },
        { op: "expire", key: dropped, ttl: launchExpired() },
      ]);
    }
  }

  /** The Node's log lines, oldest first, and how many were dropped. */
  async logs(
    launch: string,
    node: string
  ): Promise<{ lines: object[]; dropped: number }> {
    const [lines, dropped] = (await this.store.exec([
      { op: "lRange", key: NODE_LOGS(launch, node), start: 0, stop: -1 },
      { op: "get", key: NODE_LOGS_DROPPED(launch, node) },
    ])) as [string[], string | null];
    return {
      lines: (lines ?? []).map((line) => JSON.parse(line) as object),
      dropped: Number(dropped),
    };
  }

  /** Adds one invocation to the Node's open execution, opening it if needed. */
  async addInvocation(
    launch: string,
    node: string,
    { startedAt, finishedAt, waitMs, durationMs, attempt }: Invocation
  ): Promise<void> {
    const key = NODE_EXECUTION(launch, node);
    await this.store.exec([
      {
        op: "hSetNX",
        key,
        field: "startedAt",
        value: String(startedAt.getTime()),
      },
      { op: "hSetNX", key, field: "waitMs", value: String(waitMs) },
      { op: "hIncrBy", key, field: "activeMs", by: durationMs },
      { op: "hIncrBy", key, field: "invocations", by: 1 },
      {
        op: "hSet",
        key,
        fields: {
          attempts: String(attempt + 1),
          finishedAt: String(finishedAt),
        },
      },
      { op: "expire", key, ttl: launchExpired() },
    ]);
  }

  /** Closes the Node's open execution and returns it, or null without one. */
  async closeExecution(
    launch: string,
    node: string
  ): Promise<OpenExecution | null> {
    const key = NODE_EXECUTION(launch, node);
    const [open] = (await this.store.exec([
      { op: "hGetAll", key },
      { op: "del", key },
    ])) as [Record<string, string>];
    if (!open?.startedAt) {
      return null;
    }
    return {
      startedAt: Number(open.startedAt),
      finishedAt: Number(open.finishedAt),
      waitMs: Number(open.waitMs),
      activeMs: Number(open.activeMs),
      invocations: Number(open.invocations),
      attempts: Number(open.attempts),
    };
  }
}
