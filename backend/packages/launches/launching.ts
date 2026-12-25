import { notify } from "app/io";
import mongo from "app/mongo";
import { queues } from "app/queues";
import * as storage from "app/storage";
import { BASE_URL } from "consts/core";
import { LAUNCH_ROOM } from "consts/rooms";
import { createLogger } from "utils/logger";
import { mapTo, toInstance, toPlain } from "utils/transform";
import { FatalError, NotFoundError } from "types/errors";
import { dataUriToBuffer } from "data-uri-to-buffer";
import fs from "fs/promises";
import {
  ArchiveData,
  AudioData,
  BooleanData,
  FloatData,
  ImageData,
  ImagesData,
  IntegerData,
  JsonData,
  Launch,
  LaunchArtefact,
  LaunchData,
  LaunchState,
  OUTPUT_TYPES,
  OutputDataType,
  StringData,
  VideoData,
} from "models/launch";
import { LaunchStartedEvent, PipelineEvent } from "models/events";
import { childInterruptCause, InterruptCause } from "models/interrupt-cause";
import { PipelineOutput } from "models/pipeline";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { nodeJobId, plan } from "packages/nodes/plan-node";
import path from "path";
import sharp from "sharp";
import { PipelineEventType, PipelineIOType } from "types/pipeline";
import { normalizeUrl } from "utils/url";
import { Primitive } from "types/primitive";
import { ulid } from "ulid";
import { fileFormat, getFileInfo, withTempContext } from "utils/files";
import {
  archivedLaunch,
  ArchivedLaunch,
  archivedOutputTypes,
} from "./archived";
import { InputValue, liveState } from "./live-state";
import { publicErrors } from "./public-errors";
import { leaveScope, runLaunchJobId, scopeLimitSet } from "./scope";
import { sid } from "utils/string";
import { getPoster } from "utils/video";
import { download, extFromMime } from "utils/web";

const logger = createLogger("utils/launch");

export async function run(
  {
    launchedBy,
    pipeline,
    launchRequest,
    environment,
    scope,
    options,
    project,
    deploy,
    calledVia,
    parent,
    parentNode,
    callers,
    depth,
    awaitedOutputs,
    comment,
  }: Partial<Launch>,
  // a preset id lets a caller record the launch before it starts
  { id: _id = sid() }: { id?: string } = {}
): Promise<Launch> {
  const outputs = new Map<string, LaunchArtefact>();
  if (pipeline.outputs) {
    for (const [key, output] of pipeline.outputs) {
      const { type, title, order, launchThumbnail } = output;
      outputs.set(
        key,
        new LaunchArtefact({
          type,
          title,
          order,
          ...(launchThumbnail && { launchThumbnail }),
        })
      );
    }
  }

  // set inputs for nodes
  const inputs: InputValue[] = [];
  for (const [id, node] of pipeline.nodes) {
    logger.debug(`Node ${id}`);
    if (node.inputs) {
      for (const [key, input] of node.inputs) {
        const value = launchRequest.nodes?.get(id)?.inputs?.get(key);
        if (value !== undefined) {
          inputs.push({ node: id, input: key, value });
        } else if (input.required && input.default !== undefined) {
          inputs.push({ node: id, input: key, value: input.default });
        }
      }
    }
  }

  // set nodes inputs from request pipeline inputs
  if (pipeline.inputs) {
    // convert launch requests inputs
    for (const [id, { type }] of pipeline.inputs) {
      const { inputs } = launchRequest;
      if (inputs.has(id)) {
        const value = inputs.get(id);
        switch (type) {
          case "image":
          case "video": {
            const url = value as string;
            if (url?.startsWith("data")) {
              const { typeFull, buffer } = dataUriToBuffer(url);
              const fileName = [sid(), extFromMime(typeFull)].join(".");
              inputs.set(
                id,
                await storage.artefact(Buffer.from(buffer), fileName)
              );
            } else if (typeof url === "string") {
              inputs.set(id, normalizeUrl(url));
            }
            break;
          }
          case "audio":
          case "archive": {
            if (typeof value === "string" && value.startsWith("data")) {
              const data = Buffer.from(dataUriToBuffer(value).buffer);
              const format = await fileFormat(data);
              const fileName = [sid(), format].filter(Boolean).join(".");
              inputs.set(id, await storage.artefact(data, fileName));
            } else if (typeof value === "string") {
              inputs.set(id, normalizeUrl(value));
            }
            break;
          }
          case "image[]": {
            if (typeof value === "string") {
              inputs.set(id, value.split("|").map(normalizeUrl).join("|"));
            }
            break;
          }
          default:
          //
        }
      }
    }

    // set inputs for nodes
    for (const [id, input] of pipeline.inputs) {
      const requestedValue = launchRequest.inputs?.get(id);
      const value =
        requestedValue === undefined ? input.default : requestedValue;
      if (value !== undefined) {
        if (input.flows) {
          for (const [, flow] of input.flows) {
            inputs.push({ node: flow.to, input: flow.input, value });
          }
        }
      }
    }
  }

  const now = new Date();
  const launch = new Launch({
    _id,
    launchedAt: now,
    // a scoped launch starts once run_launch lets it through
    startedAt: scope?.activated ? undefined : now,
    launchedBy,
    project,
    ...(deploy && { deploy }),
    ...(calledVia && { calledVia }),
    pipeline,
    launchRequest,
    environment,
    parent: parent || null,
    ...(parentNode && { parentNode }),
    ...(callers?.length && { callers }),
    depth: depth || 0,
    ...(awaitedOutputs?.length && { awaitedOutputs }),
    scope,
    options,
    comment,
    url: `${BASE_URL}/launches/${_id}`,
    outputs,
    cursor: ulid(),
  });

  await mongo.launches.insertOne(
    (() => {
      const plain = toPlain(launch);
      // the pipeline is archived when the Launch ends (ADR 0025)
      delete plain["pipeline"];
      return plain;
    })() as { _id: string }
  );

  const limitChange = await liveState.create(launch, inputs);

  if (scope?.activated) {
    logger.debug(`Run pipeline in scope ${scope.id}`);
    // one job per Launch, which a freed slot in its scope finds (ADR 0031)
    await queues.launches.run.plan(
      { launch: launch._id, scope },
      { jobId: runLaunchJobId(launch._id) }
    );
    if (limitChange) {
      await scopeLimitSet(scope.id, limitChange, launch._id);
    }
  } else {
    await kick(launch);
  }

  if (pipeline.inputs) {
    queues.launches.inputs.set.plan({ launch: _id }, { delay: 2000 });
  }

  return launch;
}

export async function kick(launch: Launch) {
  // an ended Launch (interrupted, abandoned) never starts, however late its
  // turn comes
  if (await liveState.hasEnded(launch._id)) {
    logger.info(`Launch ${launch._id} has ended; it does not start`);
    return;
  }

  if (!launch.startedAt) {
    // only a scoped Launch starts here, when run_launch lets it through.
    // Stored before the live state: a failure in between leaves it unstarted
    // there, and run_launch's retry starts it and stores its time again
    // (#1019); the other order would leave Mongo without it for good
    launch.startedAt = new Date();
    await mongo.launches.updateOne(
      { _id: launch._id },
      { $set: { startedAt: launch.startedAt } }
    );
    await liveState.started(launch);
    workerMetrics.observeLaunchStarted(
      (launch.startedAt.getTime() - launch.launchedAt.getTime()) / 1000
    );
    try {
      // a page open on the Launch read it while it waited: it learns its
      // start here, whatever `options.notify` says (#1036)
      notify(
        LAUNCH_ROOM(launch._id),
        "launch_started" satisfies PipelineEventType,
        new LaunchStartedEvent({
          launch: launch._id,
          startedAt: launch.startedAt,
        })
      );
    } catch (e) {
      // the Launch starts anyway; the page reads its start on its next resync
      logger.error(e);
    }
  }

  const {
    pipeline,
    launchRequest: { inclusive },
  } = launch;

  const first = [...(inclusive?.nodes || launch.pipeline.start.nodes)].map(
    (node) => ({ node, jobId: nodeJobId(launch._id) })
  );
  await liveState.kicked(
    launch._id,
    first.map(({ jobId }) => jobId)
  );
  for (const { node, jobId } of first) {
    await plan(node, pipeline.nodes.get(node), launch._id, { jobId });
  }
}

// interrupts the launch and, recursively, every child launch it started: its
// running nodes are stopped and their watchers told; a worker records the
// interrupted runs. The cause tells why; the first one a Launch got stays, and
// its children get the cause that follows from it (childInterruptCause)
export async function interrupt(
  id: string,
  cause: InterruptCause
): Promise<void> {
  const stopped = await liveState.interrupt(id, cause);
  try {
    await queues.launches.interrupted.record.plan({ launch: id });
  } catch (e) {
    // the interrupt holds without its metrics
    logger.error(e);
  }
  let launch: Launch | null = null;
  try {
    // its place in the scope goes to the next Launch; one that already left
    // (a finished Launch) is not in the scope any more
    launch = await liveState.get(id);
    if (launch) {
      await leaveScope(launch);
    }
  } catch (e) {
    // the interrupt holds; the scope drops the ended Launch on its next read
    logger.error(e);
  }
  try {
    // the launch room hears it whatever `options.notify` says
    for (const node of stopped) {
      notify(
        LAUNCH_ROOM(id),
        "node_stopped",
        mapTo({ launch: id, node }, PipelineEvent)
      );
    }
  } catch (e) {
    // the nodes stay stopped; watchers see it on their next status read
    logger.error(e);
  }
  const children = await mongo.launches.distinct("_id", { parent: id });
  for (const child of children) {
    await interrupt(child, childInterruptCause(cause));
  }
}

export async function getPlain(id: string): Promise<object> {
  const plain = await liveState.getPlain(id);
  if (!plain) {
    throw new NotFoundError(`Launch ${id} is not found`);
  }
  return plain;
}

export async function get(id: string): Promise<Launch> {
  return toInstance(await getPlain(id), Launch);
}

// Serves a live Launch while its live state lasts, then its archive (ADR
// 0025); NotFound when it has neither.
export async function state(id: string): Promise<LaunchState> {
  const live = await liveState.get(id);
  if (live) {
    return stateOf(live);
  }
  const archived = await archivedOrNotFound(id);
  return new LaunchState({
    launchedAt: archived.launchedAt,
    errors: publicErrors(archived.errors, archived.failures),
    outputs: stateOutputs(
      await archivedOutputTypes(archived),
      archived.outputs
    ),
  });
}

// the state of a Launch already loaded; its errors are the ones Deploy
// consumers see (`publicErrors`)
export async function stateOf(launch: Launch): Promise<LaunchState> {
  const { _id: id, launchedAt, pipeline } = launch;
  return new LaunchState({
    launchedAt,
    errors: await consumerErrors(id),
    outputs: stateOutputs(pipeline.outputs, await liveState.outputs(launch)),
  });
}

// JSON outputs are served parsed
function stateOutputs(
  types: Map<string, PipelineOutput>,
  values: Map<string, Primitive>
): Map<string, Primitive> {
  const outputs = new Map<string, Primitive>();
  for (const [key, value] of values) {
    switch (types.get(key)?.type) {
      case "json":
        outputs.set(key, JSON.parse(value as string));
        break;
      default:
        outputs.set(key, value);
    }
  }
  return outputs;
}

export async function data(id: string): Promise<LaunchData> {
  const live = await liveState.get(id);
  if (live) {
    return new LaunchData({
      launchedAt: live.launchedAt,
      errors: await consumerErrors(id),
      outputs: dataOutputs(await liveState.outputData(live)),
    });
  }
  const archived = await archivedOrNotFound(id);
  return new LaunchData({
    launchedAt: archived.launchedAt,
    errors: publicErrors(archived.errors, archived.failures),
    outputs: dataOutputs(archived.outputData),
  });
}

function dataOutputs(data: Map<string, object>): Map<string, LaunchArtefact> {
  const outputs = new Map<string, LaunchArtefact>();
  for (const [key, json] of data) {
    outputs.set(
      key,
      toInstance(json, OUTPUT_TYPES[(json as { type: string }).type])
    );
  }
  return outputs;
}

async function archivedOrNotFound(id: string): Promise<ArchivedLaunch> {
  const archived = await archivedLaunch(id);
  if (!archived) {
    throw new NotFoundError(`Launch ${id} is not found`);
  }
  return archived;
}

// the live Launch's errors as Deploy consumers see them (#835)
async function consumerErrors(id: string): Promise<string[]> {
  const { errors, failures } = await liveState.errorsWithFailures(id);
  return publicErrors(errors, failures);
}

export async function getIOData(
  launch: string,
  bucket: "artefacts" | "outputs" | null,
  container: "inputs" | "outputs" | "nodes",
  id: string,
  type: PipelineIOType,
  value: Primitive
): Promise<OutputDataType> {
  switch (type) {
    case "boolean":
      return new BooleanData({
        value: value as boolean,
      });
    case "integer":
      return new IntegerData({
        value: value as number,
      });
    case "float":
      return new FloatData({
        value: value as number,
      });
    case "string":
      return new StringData({
        value: value as string,
      });
    case "string[]": {
      const values = (value as string).split("|");
      return new StringData({
        value: values.join(", "),
      });
    }
    case "json":
      return new JsonData({
        value: JSON.parse(value as string),
      });
    case "image": {
      const url = value as string;
      const { data } = await download(url);
      const { ext } = await getFileInfo(data);
      const fileName = `${launch}_${container}_${id}.${ext}`;

      const { width, height } = await sharp(data).metadata();
      return new ImageData({
        format: ext,
        url:
          storage.bucket(url) !== (bucket ?? null)
            ? await storage.output(data, fileName)
            : url,
        width,
        height,
      });
    }
    case "image[]": {
      const images = [];
      const urls = (value as string).split("|");
      let index = 0;
      for (const url of urls) {
        const { data } = await download(url);
        const { ext } = await getFileInfo(data);
        const fileName = `${launch}_${container}_${id}_${index++}.${ext}`;
        const { width, height } = await sharp(data).metadata();
        images.push(
          new ImageData({
            format: ext,
            url:
              storage.bucket(url) !== (bucket ?? null)
                ? await storage.output(data, fileName)
                : url,
            width,
            height,
          })
        );
      }
      return new ImagesData({
        images,
      });
    }
    case "video": {
      const url = value as string;
      const { data } = await download(url);
      const { ext } = await getFileInfo(data);
      const name = `${launch}_${container}_${id}`;
      const fileName = {
        video: `${name}.${ext}`,
        poster: `${name}_poster.jpg`,
      };

      let poster: Buffer;
      await withTempContext(async (tmpFolder) => {
        const filePath = path.join(tmpFolder, fileName.video);
        await fs.writeFile(filePath, new Uint8Array(data));
        poster = await getPoster(filePath);
      });

      const { width, height } = await sharp(poster).metadata();

      return new VideoData({
        format: ext,
        url:
          storage.bucket(url) !== (bucket ?? null)
            ? await storage.output(data, fileName.video)
            : url,
        poster: await storage.output(poster, fileName.poster),
        width,
        height,
      });
    }
    case "audio":
    case "archive": {
      const url = value as string;
      const { data } = await download(url);
      const format = await fileFormat(data, url);
      const fileName = [`${launch}_${container}_${id}`, format]
        .filter(Boolean)
        .join(".");
      const DataClass = type === "audio" ? AudioData : ArchiveData;
      return new DataClass({
        format,
        url:
          storage.bucket(url) !== (bucket ?? null)
            ? await storage.output(data, fileName)
            : url,
      });
    }
    default:
      throw new FatalError(`Unknown output type ${type}`);
  }
}
