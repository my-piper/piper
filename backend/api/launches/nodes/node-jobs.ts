import api from "app/api";
import { toInstance, toPlain } from "utils/transform";
import { DataError } from "types/errors";
import orderBy from "lodash/orderBy";
import { liveState } from "packages/launches/live-state";
import { handle } from "utils/http";
import { loadLaunch } from "packages/access";
import { processQueue } from "packages/nodes/plan-node";
import { BullJob } from "./models/bull-job";
import { NodeJob } from "./models/node-job";

api.get(
  "/api/launches/:launch/nodes/:node/jobs",
  handle(({ currentUser }) => async ({ params }) => {
    await loadLaunch(currentUser, params.launch, "view");

    const launch = await liveState.get(params.launch);
    if (!launch) {
      // jobs are not archived (ADR 0025)
      return [];
    }

    const { pipeline } = launch;

    const node = pipeline.nodes.get(params.node);
    if (!node) {
      throw new DataError("Node is not found in pipeline");
    }

    const queue = processQueue(node);

    const jobs = [];
    for (const id of await liveState.jobs(launch._id, params.node)) {
      const job = await queue.getJob(id);
      if (!job) {
        // removed by the queue: past its retention, or a finished retry
        continue;
      }
      const x = toInstance(job.toJSON(), BullJob);
      jobs.push(toPlain(new NodeJob(x)));
    }
    return orderBy(jobs, "finishedAt", "desc");
  })
);
