import mongo from "app/mongo";
import { queues } from "app/queues";
import * as storage from "app/storage";
import { FAILED_BUCKET_NAME } from "consts/storage";
import chunk from "lodash/chunk";
import isEmpty from "lodash/isEmpty";
import isPlainObject from "lodash/isPlainObject";
import isUndefined from "lodash/isUndefined";
import mapValues from "lodash/mapValues";
import omitBy from "lodash/omitBy";
import { InterruptCause } from "models/interrupt-cause";
import { LaunchRunStatus } from "models/launch-run";
import { Pipeline } from "models/pipeline";
import { createLogger } from "utils/logger";
import { toInstance } from "utils/transform";
import type { ArchivedNode } from "./archive-launch";
import { joinNodeInputDefaults } from "./input-defaults";
import { liveState } from "./live-state";
import { snapshotPipeline } from "./pipeline-snapshots";

const logger = createLogger("keep-files");

// how many files of a Launch are copied at once
const COPIES = 5;

// where a Launch's own records hold its files. Errors stay as they were
// written: their text is what the Node said.
const LAUNCH_FIELDS = [
  "launchRequest",
  "inputs",
  "outputs",
  "archived",
] as const;
const NODE_FIELDS = ["state", "inputs", "outputs", "logs"] as const;

type Outcome = {
  status?: LaunchRunStatus;
  interruptCause?: InterruptCause;
  parent?: string | null;
};

type StoredLaunch = {
  _id: string;
  pipelineHash?: string;
  launchRequest?: object;
  inputs?: object;
  outputs?: object;
  archived?: { outputs?: object; outputData?: object };
};

type StoredArtefact = { _id: string; data?: unknown };

type Records = {
  launch: StoredLaunch;
  nodes: ArchivedNode[];
  artefacts: StoredArtefact[];
};

export type KeptFiles = {
  // files now in the bucket for failed Launches
  kept: number;
  // files that had already expired
  gone: number;
};

/**
 * Whether the Launch failed, or was stopped because a Launch above it did. A
 * Child Launch of a failed one is told so (`parent_failed`); one further down
 * only that its parent was interrupted, so its parents are asked.
 */
async function failed(id: string): Promise<boolean> {
  let current: string | null = id;
  while (current) {
    const launch: Outcome | null = await mongo.launches.findOne<Outcome>(
      { _id: current },
      { projection: { status: 1, interruptCause: 1, parent: 1 } }
    );
    if (!launch) {
      return false;
    }
    if (launch.status === "error") {
      return true;
    }
    // a failing parent leaves its cause on finished Child Launches too
    if (launch.status === "done") {
      return false;
    }
    // a parent may not have recorded its run yet
    const cause: InterruptCause | null =
      launch.interruptCause ?? (await liveState.interruptCause(current));
    if (cause === "parent_failed") {
      return true;
    }
    if (cause !== "parent_interrupted") {
      return false;
    }
    current = launch.parent ?? null;
  }
  return false;
}

/**
 * Plans keeping the files of an archived Launch longer, when it failed and a
 * bucket for them is set (ADR 0036). Answers whether it did.
 */
export async function planKeepFiles(launch: string): Promise<boolean> {
  if (FAILED_BUCKET_NAME === null || !(await failed(launch))) {
    return false;
  }
  await queues.launches.files.keep.plan({ launch });
  return true;
}

// the value with every file URL in its strings replaced; the same value when
// it holds none
function replaceFiles<T>(value: T, replace: (url: string) => string): T {
  if (typeof value === "string") {
    return storage.replaceLaunchFiles(value, replace) as T;
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => replaceFiles(item, replace));
    return items.some((item, i) => item !== value[i]) ? (items as T) : value;
  }
  if (isPlainObject(value)) {
    const source = value as { [key: string]: unknown };
    const fields = mapValues(source, (field) => replaceFiles(field, replace));
    return Object.keys(source).some((key) => fields[key] !== source[key])
      ? (fields as T)
      : value;
  }
  return value;
}

// the fields of a record that change with its files replaced
function changedFields<T extends object>(
  record: T,
  fields: readonly (keyof T & string)[],
  replace: (url: string) => string
): { [field: string]: unknown } {
  return Object.fromEntries(
    fields
      .map((field) => [field, replaceFiles(record[field], replace)] as const)
      .filter(([field, value]) => value !== record[field])
  );
}

// user data goes in as $literal: it may hold keys with "." or "$" (#815)
const setLiteral = (fields: { [field: string]: unknown }) => [
  { $set: mapValues(fields, (value) => ({ $literal: value })) },
];

async function readRecords(id: string): Promise<Records | null> {
  const launch = await mongo.launches.findOne<StoredLaunch>(
    { _id: id },
    {
      projection: {
        pipelineHash: 1,
        ...Object.fromEntries(LAUNCH_FIELDS.map((field) => [field, 1])),
      },
    }
  );
  if (!launch) {
    return null;
  }
  const [nodes, artefacts] = await Promise.all([
    mongo.launchNodes.find<ArchivedNode>({ launch: id }).toArray(),
    mongo.launchArtefacts
      .find<StoredArtefact>({ launch: id }, { projection: { data: 1 } })
      .toArray(),
  ]);
  return { launch, nodes: await withFileDefaults(launch, nodes), artefacts };
}

// The Nodes with the files they hold as a pipeline input's default (#950) as
// inputs of their own: the snapshot is shared with other Launches, so its
// URLs can't change.
async function withFileDefaults(
  { pipelineHash }: StoredLaunch,
  nodes: ArchivedNode[]
): Promise<ArchivedNode[]> {
  if (!pipelineHash || !nodes.some(({ inputDefaults }) => inputDefaults)) {
    return nodes;
  }
  const plain = await snapshotPipeline(pipelineHash, ["inputs", "nodes"]);
  if (!plain) {
    return nodes;
  }
  const pipeline = toInstance(plain, Pipeline);
  return nodes.map((node) => {
    const defaults = joinNodeInputDefaults(
      pipeline,
      node.node,
      {},
      node.inputDefaults ?? {}
    );
    const files = Object.fromEntries(
      Object.entries(defaults).filter(
        ([, value]) => replaceFiles(value, () => "") !== value
      )
    );
    return Object.keys(files).length > 0
      ? { ...node, inputs: { ...node.inputs, ...files } }
      : node;
  });
}

function filesOf({ launch, nodes, artefacts }: Records): Set<string> {
  const files = new Set<string>();
  const collect = (url: string) => {
    files.add(url);
    return url;
  };
  LAUNCH_FIELDS.forEach((field) => replaceFiles(launch[field], collect));
  for (const node of nodes) {
    NODE_FIELDS.forEach((field) => replaceFiles(node[field], collect));
  }
  artefacts.forEach(({ data }) => replaceFiles(data, collect));
  return files;
}

async function relink(
  { launch, nodes, artefacts }: Records,
  replace: (url: string) => string
): Promise<void> {
  const nodeUpdates = nodes
    .map((node) => ({
      _id: node._id,
      fields: changedFields(node, NODE_FIELDS, replace),
    }))
    .filter(({ fields }) => Object.keys(fields).length > 0);
  if (nodeUpdates.length > 0) {
    // readers put a default over a stored input: a default now stored as an
    // input of its own leaves `inputDefaults`
    const byId = new Map(nodes.map((node) => [node._id, node]));
    await mongo.launchNodes.bulkWrite(
      nodeUpdates.map(({ _id, fields }) => ({
        updateOne: {
          filter: { _id },
          update: setLiteral({
            ...fields,
            ...withoutStoredDefaults(byId.get(_id), fields),
          }),
        },
      }))
    );
  }

  const artefactUpdates = artefacts
    .map((artefact) => ({
      _id: artefact._id,
      fields: changedFields(artefact, ["data"], replace),
    }))
    .filter(({ fields }) => Object.keys(fields).length > 0);
  if (artefactUpdates.length > 0) {
    await mongo.launchArtefacts.bulkWrite(
      artefactUpdates.map(({ _id, fields }) => ({
        updateOne: { filter: { _id }, update: setLiteral(fields) },
      }))
    );
  }

  await relinkLaunch(launch, replace);
}

// Outputs are replaced one by one: one still rendering merges its own into the
// Launch and its archive meanwhile.
async function relinkLaunch(
  launch: StoredLaunch,
  replace: (url: string) => string
): Promise<void> {
  const merged = (path: string, value: object | undefined) => {
    const entries = changedFields(
      (value ?? {}) as { [key: string]: unknown },
      Object.keys(value ?? {}),
      replace
    );
    return Object.keys(entries).length > 0
      ? { $mergeObjects: [`$${path}`, { $literal: entries }] }
      : undefined;
  };
  const { outputs, archived } = launch;
  const archive = omitBy(
    {
      outputs: merged("archived.outputs", archived?.outputs),
      outputData: merged("archived.outputData", archived?.outputData),
    },
    isUndefined
  );
  const fields = omitBy(
    {
      ...mapValues(
        changedFields(launch, ["launchRequest", "inputs"], replace),
        (value) => ({ $literal: value })
      ),
      outputs: merged("outputs", outputs),
      archived: isEmpty(archive)
        ? undefined
        : { $mergeObjects: ["$archived", archive] },
    },
    isUndefined
  );
  if (!isEmpty(fields)) {
    await mongo.launches.updateOne({ _id: launch._id }, [{ $set: fields }]);
  }
}

function withoutStoredDefaults(
  { inputs, inputDefaults }: ArchivedNode,
  fields: { [field: string]: unknown }
): { inputDefaults?: { [input: string]: string } } {
  if (!inputDefaults || !("inputs" in fields)) {
    return {};
  }
  return {
    inputDefaults: Object.fromEntries(
      Object.entries(inputDefaults).filter(([input]) => !(input in inputs))
    ),
  };
}

/**
 * Copies the files that a failed Launch's records refer to into the bucket
 * for them and points the records at the copies (ADR 0036). The originals
 * stay for whoever else refers to them. A file that is gone keeps its URL.
 * Running again copies only what is not relinked yet.
 */
export async function keepLaunchFiles(id: string): Promise<KeptFiles> {
  const records = await readRecords(id);
  if (!records) {
    return { kept: 0, gone: 0 };
  }
  const files = [...filesOf(records)];
  const copies = new Map<string, string>();
  const failures: unknown[] = [];
  for (const urls of chunk(files, COPIES)) {
    const results = await Promise.allSettled(urls.map(storage.keepFailed));
    results.forEach((result, i) => {
      if (result.status === "rejected") {
        failures.push(result.reason);
      } else if (result.value) {
        copies.set(urls[i], result.value);
      }
    });
  }
  // Read again: copying takes long, and an output rendered meanwhile is there
  const current = copies.size > 0 ? await readRecords(id) : null;
  if (current) {
    await relink(current, (url) => copies.get(url) ?? url);
  }
  const gone = files.length - copies.size - failures.length;
  if (gone > 0) {
    logger.warn(`${gone} files of the failed launch ${id} are already gone`);
  }
  // after relinking: a file that can't be copied does not cost the others
  if (failures.length > 0) {
    throw failures[0];
  }
  return { kept: copies.size, gone };
}
