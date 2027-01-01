import get from "lodash/get";
import groupBy from "lodash/groupBy";
import orderBy from "lodash/orderBy";
import pick from "lodash/pick";
import uniqBy from "lodash/uniqBy";
import { ENDED_STATUSES, LaunchRunStatus } from "models/launch-run";
import { InterruptCause } from "models/interrupt-cause";
import { pipelineHash } from "./pipeline-hash";
import {
  ArchivedNode,
  ArchivedRun,
  Entries,
  ErrorGroupRow,
  ErrorGroupsQuery,
  LaunchesPage,
  LaunchHistory,
  LaunchRewrite,
  LaunchTimes,
  LaunchVisibility,
  LISTED_FIELDS,
  NodeRewrite,
  SignedFailures,
  StoredFailure,
} from "./store";

type Failure = StoredFailure & {
  node?: string;
  kind?: "user" | "app";
  nodeTitle?: string;
};

type Document = {
  _id: string;
  launchedAt?: Date;
  startedAt?: Date;
  status?: LaunchRunStatus;
  interruptCause?: InterruptCause;
  parent?: string | null;
  parentNode?: string;
  calledVia?: string;
  cursor?: string;
  deploy?: { prefix?: string | null; slug: string } | null;
  errors?: string[];
  failures?: Failure[];
  outputs?: Entries;
  archived?: { at?: Date; outputs?: Entries; outputData?: Entries };
  pipelineHash?: string;
  [field: string]: unknown;
};

const isEnded = ({ status }: Document) => ENDED_STATUSES.includes(status);

const timeOf = ({ launchedAt }: Document) =>
  launchedAt ? new Date(launchedAt).getTime() : NaN;

const newestFirst = (documents: Document[]) =>
  orderBy(documents, [timeOf], ["desc"]);

function isVisible(document: Document, visibleTo: LaunchVisibility) {
  if (visibleTo === "all") {
    return true;
  }
  const { user, projects } = visibleTo;
  return (
    get(document, "launchedBy._id") === user ||
    get(document, "project.createdBy._id") === user ||
    projects.includes(get(document, "project._id") as unknown as string)
  );
}

function hasParent({ parent = null }: Document, wanted = "null") {
  switch (wanted) {
    case "any":
      return true;
    case "null":
      return parent === null;
    case "child":
      return parent !== null;
    default:
      return parent === wanted;
  }
}

function matchesPage(document: Document, page: LaunchesPage): boolean {
  const { deploy, failure, since, status } = page;
  return [
    isVisible(document, page.visibleTo),
    hasParent(document, page.parent),
    !page.parentNode || document.parentNode === page.parentNode,
    !page.project || get(document, "project._id") === page.project,
    !page.launchedBy || get(document, "launchedBy._id") === page.launchedBy,
    !deploy ||
      (document.deploy?.slug === deploy.slug &&
        (document.deploy.prefix ?? null) === deploy.prefix),
    !failure ||
      Object.values(failure).every((value) => value === undefined) ||
      document.failures?.some(
        ({ node, signature, kind }) =>
          (failure.node === undefined || node === failure.node) &&
          (failure.signature === undefined ||
            signature === failure.signature) &&
          (failure.kind === undefined || (kind ?? "app") === failure.kind)
      ),
    !since || timeOf(document) >= since.getTime(),
    !status ||
      (status === "unended" ? !isEnded(document) : document.status === status),
    !page.cursor || document.cursor < page.cursor,
  ].every(Boolean);
}

// where a Launch came from (LaunchOrigin), as mongo-error-groups tells it
function originOf({ calledVia, parent, deploy }: Document): string {
  if (calledVia === "child" || (parent ?? null) !== null) {
    return "child";
  }
  if (["api", "mcp", "draft", "test"].includes(calledVia)) {
    return calledVia;
  }
  return deploy ? "api" : "ui";
}

/**
 * The Launch history in memory, for unit tests. Everything it takes and
 * answers is a copy, as with a database.
 */
export class MemoryLaunchHistory implements LaunchHistory {
  private launches = new Map<string, Document>();
  private nodes = new Map<string, ArchivedNode>();
  private pipelines = new Map<string, object>();

  /** Empties the history, between tests. */
  clear() {
    this.launches.clear();
    this.nodes.clear();
    this.pipelines.clear();
  }

  /** Stores a Launch as some earlier run left it, over one with its `_id`. */
  seed(...launches: { _id: string; [field: string]: unknown }[]) {
    for (const launch of launches) {
      this.launches.set(launch._id, structuredClone(launch));
    }
  }

  /** Stores an archived Node; what is left out is empty. */
  seedNode(
    node: Pick<ArchivedNode, "launch" | "node"> & Partial<ArchivedNode>
  ) {
    const _id = `${node.launch}:${node.node}`;
    this.nodes.set(
      _id,
      structuredClone({
        _id,
        archivedAt: new Date(),
        status: null,
        state: null,
        progress: null,
        inputs: {},
        outputs: null,
        children: null,
        logs: { lines: [], dropped: 0 },
        ...node,
      })
    );
  }

  /** Stores a pipeline's snapshot, and answers its hash (or `hash`). */
  seedPipeline(pipeline: object, hash = pipelineHash(pipeline)): string {
    this.pipelines.set(hash, structuredClone(pipeline));
    return hash;
  }

  /** Every Launch as stored, in the order they came. */
  stored(): Document[] {
    return structuredClone([...this.launches.values()]);
  }

  private where(matches: (document: Document) => boolean) {
    return [...this.launches.values()].filter(matches);
  }

  private update(id: string, change: (document: Document) => object): boolean {
    const document = this.launches.get(id);
    if (document) {
      Object.assign(document, structuredClone(change(document)));
    }
    return !!document;
  }

  async add(launch: { _id: string }) {
    if (this.launches.has(launch._id)) {
      throw new Error(`Launch ${launch._id} is stored already`);
    }
    this.seed(launch);
  }

  async setStarted(id: string, startedAt: Date) {
    this.update(id, () => ({ startedAt }));
  }

  async setInputs(id: string, inputs: unknown) {
    this.update(id, () => ({ inputs }));
  }

  async setErrors(id: string, errors: string[], failures: object[]) {
    this.update(id, () => ({ errors, failures }));
  }

  async setStatus(
    id: string,
    status: LaunchRunStatus,
    interruptCause: InterruptCause | null
  ) {
    this.update(id, (stored) =>
      stored.status ? {} : { status, ...(interruptCause && { interruptCause }) }
    );
  }

  async setOutput(id: string, key: string, output: object, shown: object) {
    this.update(id, ({ outputs, archived }) => ({
      outputs: {
        ...outputs,
        [key]: { ...(outputs?.[key] as object), ...output },
      },
      ...(archived && {
        archived: {
          ...archived,
          outputData: { ...archived.outputData, [key]: shown },
        },
      }),
    }));
  }

  async archive(id: string, run: ArchivedRun) {
    const { pipeline, errors, failures, status, interruptCause } = run;
    const pipelineHash = this.seedPipeline(pipeline);
    const found = this.update(id, (stored) => ({
      pipelineHash,
      errors,
      failures,
      ...(status && { status: stored.status ?? status }),
      ...(status === "interrupted" &&
        interruptCause && {
          interruptCause: stored.interruptCause ?? interruptCause,
        }),
    }));
    if (found) {
      run.nodes.forEach((node) =>
        this.nodes.set(node._id, structuredClone(node))
      );
    }
    return found;
  }

  async completeArchive(id: string, outputs: Entries, outputData: Entries) {
    this.update(id, () => ({
      archived: { at: new Date(), outputs, outputData },
    }));
  }

  async addArchivedData(id: string, outputData: Entries) {
    await this.rewrite(id, { archivedOutputData: outputData });
  }

  async read<T extends object>(id: string, fields?: readonly string[]) {
    const document = this.launches.get(id);
    return document
      ? (structuredClone(
          fields ? pick(document, ["_id", ...fields]) : document
        ) as T & { _id: string })
      : null;
  }

  async readMany<T extends object>(
    ids: string[],
    fields: readonly string[],
    visibleTo: LaunchVisibility = "all"
  ) {
    return this.where(
      (document) => ids.includes(document._id) && isVisible(document, visibleTo)
    ).map(
      (document) =>
        structuredClone(pick(document, ["_id", ...fields])) as T & {
          _id: string;
        }
    );
  }

  async list(page: LaunchesPage) {
    return newestFirst(this.where((document) => matchesPage(document, page)))
      .slice(0, page.limit)
      .map((document) =>
        structuredClone(pick(document, ["_id", ...LISTED_FIELDS]) as Document)
      );
  }

  async childrenOf(parent: string) {
    return this.where((document) => document.parent === parent).map(
      ({ _id }) => _id
    );
  }

  async errorGroups({ project, since, origin, limit }: ErrorGroupsQuery) {
    const parent = { all: "any", direct: "null", called: "child" }[origin];
    const failed = newestFirst(
      this.where(
        (document) =>
          document.status === "error" &&
          get(document, "project._id") === project &&
          timeOf(document) >= since.getTime() &&
          hasParent(document, parent)
      )
    );
    const keyOf = (failure: Failure) =>
      JSON.stringify([
        failure.node ?? "",
        failure.signature ?? failure.message,
        failure.kind ?? "app",
      ]);
    // one row per Launch and group, newest Launch first
    const rows = failed.flatMap((document) => {
      const failures: Failure[] = document.failures?.length
        ? document.failures
        : (document.errors ?? []).map((message) => ({ message }));
      return uniqBy(failures, keyOf).map((failure) => ({ document, failure }));
    });
    const groups = Object.values(
      groupBy(rows, ({ failure }) => keyOf(failure))
    ).map((group): ErrorGroupRow => {
      const [{ document: latest, failure }] = group;
      const { message, cause, nodeTitle } = failure;
      return {
        node: failure.node ?? "",
        signature: failure.signature ?? message,
        kind: failure.kind ?? "app",
        launches: group.length,
        firstSeen: group.at(-1).document.launchedAt,
        lastSeen: latest.launchedAt,
        latest: { message, cause, nodeTitle },
        origins: [...new Set(group.map((row) => originOf(row.document)))],
      };
    });
    return {
      failed: failed.length,
      groups: structuredClone(
        orderBy(
          groups,
          ["launches", "lastSeen", "node", "signature", "kind"],
          ["desc", "desc", "asc", "asc", "asc"]
        ).slice(0, limit)
      ),
    };
  }

  async readNode(launch: string, node: string) {
    return structuredClone(this.nodes.get(`${launch}:${node}`) ?? null);
  }

  async readNodes(launch: string) {
    return structuredClone(
      [...this.nodes.values()].filter((node) => node.launch === launch)
    );
  }

  async readPipeline(hash: string, fields?: string[]) {
    const pipeline = this.pipelines.get(hash);
    return pipeline
      ? structuredClone(fields ? pick(pipeline, fields) : pipeline)
      : null;
  }

  async countEndedBefore(before: Date) {
    return this.where(
      (document) => isEnded(document) && timeOf(document) < before.getTime()
    ).length;
  }

  async *launchedBefore(before: Date, which: "ended" | "unended") {
    yield* this.where(
      (document) =>
        isEnded(document) === (which === "ended") &&
        timeOf(document) < before.getTime()
    ).map(({ _id }) => _id);
  }

  async *unarchived(since: Date) {
    yield* this.times(
      (document) =>
        isEnded(document) &&
        !document.archived &&
        timeOf(document) >= since.getTime()
    );
  }

  async *unended(since: Date, before: Date) {
    yield* this.times(
      (document) =>
        !isEnded(document) &&
        timeOf(document) >= since.getTime() &&
        timeOf(document) < before.getTime()
    );
  }

  private times(matches: (document: Document) => boolean): LaunchTimes[] {
    return newestFirst(this.where(matches)).map(
      (document) =>
        structuredClone(
          pick(document, ["_id", "launchedAt", "startedAt"])
        ) as LaunchTimes
    );
  }

  private removeNodes(launches: string[]) {
    for (const [_id, { launch }] of this.nodes) {
      if (launches.includes(launch)) {
        this.nodes.delete(_id);
      }
    }
  }

  async remove(ids: string[]) {
    this.removeNodes(ids);
    return ids.filter((id) => this.launches.delete(id)).length;
  }

  async removeOrphanNodes(since: Date) {
    const recent = [...this.nodes.values()]
      .filter(({ archivedAt }) => archivedAt >= since)
      .map(({ launch }) => launch);
    const orphans = [...new Set(recent)].filter((id) => !this.launches.has(id));
    this.removeNodes(orphans);
    return orphans.length;
  }

  async *withFailures() {
    for (const { _id, failures } of this.where(
      (document) => document.failures?.length > 0
    )) {
      yield structuredClone({ _id, failures });
    }
  }

  async signFailures(signed: SignedFailures[]) {
    for (const { _id, signatures } of signed) {
      this.update(_id, ({ failures }) => ({
        failures: failures.map((failure, i) =>
          signatures.has(i)
            ? { ...failure, signature: signatures.get(i) }
            : failure
        ),
      }));
    }
  }

  async rewrite(id: string, changes: LaunchRewrite) {
    const { outputs, archivedOutputs, archivedOutputData, ...replaced } =
      changes;
    this.update(id, ({ outputs: stored, archived }) => ({
      ...replaced,
      ...(outputs && { outputs: { ...stored, ...outputs } }),
      ...((archivedOutputs || archivedOutputData) && {
        archived: {
          ...archived,
          ...(archivedOutputs && {
            outputs: { ...archived?.outputs, ...archivedOutputs },
          }),
          ...(archivedOutputData && {
            outputData: { ...archived?.outputData, ...archivedOutputData },
          }),
        },
      }),
    }));
  }

  async rewriteNodes(changes: NodeRewrite[]) {
    for (const { _id, fields } of changes) {
      const node = this.nodes.get(_id);
      if (node) {
        Object.assign(node, structuredClone(fields));
      }
    }
  }

  // nothing expires in memory
  async syncPipelineRetention(): Promise<null> {
    return null;
  }
}
