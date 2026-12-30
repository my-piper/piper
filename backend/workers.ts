import { JobsQueue } from "app/queue";
import { queues } from "app/queues";
import { ProcessNodeJob } from "models/jobs/process-node-job";

// The composition root of the workers (ADR 0013): job modules only export
// their handlers, and each queue is bound to its handler here. The keys of
// Workers are the ids `npm run worker -- -w <ids>` takes; importing this
// module starts nothing.
export type Queue = {
  queue: JobsQueue<unknown>;
  start: () => Promise<void>;
};

type Worker = {
  queues: Map<string, Queue>;
};

type Handlers<T> = Parameters<JobsQueue<T>["process"]>;

// Loads the job module only when its queue is processed by this worker.
function consume<T>(
  queue: JobsQueue<T>,
  load: () => Promise<Handlers<T>>
): Queue {
  return {
    queue: queue as JobsQueue<unknown>,
    start: async () => {
      queue.process(...(await load()));
    },
  };
}

async function processNode(): Promise<Handlers<ProcessNodeJob>> {
  const [{ processNode }, { processNodeError }] = await Promise.all([
    import("jobs/process-node/process-node-handler"),
    import("jobs/process-node/process-node-error"),
  ]);
  return [processNode, processNodeError];
}

export const Workers = new Map<string, Worker>([
  [
    "process_rapid_nodes",
    {
      queues: new Map([
        [
          "process_rapid_nodes",
          consume(queues.nodes.process.rapid, processNode),
        ],
      ]),
    },
  ],
  [
    "process_regular_nodes",
    {
      queues: new Map([
        [
          "process_regular_nodes",
          consume(queues.nodes.process.regular, processNode),
        ],
      ]),
    },
  ],
  [
    "process_deferred_nodes",
    {
      queues: new Map([
        [
          "process_deferred_nodes",
          consume(queues.nodes.process.deferred, processNode),
        ],
      ]),
    },
  ],
  [
    "process_protracted_nodes",
    {
      queues: new Map([
        [
          "process_protracted_nodes",
          consume(queues.nodes.process.protracted, processNode),
        ],
      ]),
    },
  ],
  [
    "run_launches",
    {
      queues: new Map([
        [
          "run_launches",
          consume(queues.launches.run, async () => [
            (await import("jobs/run-launch")).runLaunch,
          ]),
        ],
      ]),
    },
  ],
  [
    "set_launches_io",
    {
      queues: new Map([
        [
          "set_launch_inputs",
          consume(queues.launches.inputs.set, async () => [
            (await import("jobs/set-launch-inputs")).setLaunchInputs,
          ]),
        ],
        [
          "set_launch_output",
          consume(queues.launches.outputs.set, async () => [
            (await import("jobs/set-launch-output")).setLaunchOutput,
          ]),
        ],
        [
          "save_node_artefacts",
          consume(queues.launches.artefacts.save, async () => [
            (await import("jobs/save-launch-artefacts")).saveLaunchArtefacts,
          ]),
        ],
        [
          "set_launch_errors",
          consume(queues.launches.errors.set, async () => [
            (await import("jobs/set-launch-errors")).setLaunchErrors,
          ]),
        ],
        [
          "archive_launch",
          consume(queues.launches.archive, async () => [
            (await import("jobs/archive-launch")).archiveLaunchJob,
          ]),
        ],
        [
          "record_test_result",
          consume(queues.launches.testResult, async () => [
            (await import("jobs/record-test-result")).recordTestResultJob,
          ]),
        ],
        [
          "keep_launch_files",
          consume(queues.launches.files.keep, async () => [
            (await import("jobs/keep-launch-files")).keepLaunchFilesJob,
          ]),
        ],
        [
          "record_launch_interrupted",
          consume(queues.launches.interrupted.record, async () => [
            (await import("jobs/record-launch-interrupted"))
              .recordLaunchInterrupted,
          ]),
        ],
      ]),
    },
  ],
  [
    "update_packages",
    {
      queues: new Map([
        [
          "check_updates",
          consume(queues.packages.checkUpdates, async () => [
            (await import("jobs/check-package-updates")).checkPackageUpdates,
          ]),
        ],
        [
          "update_packages",
          consume(queues.packages.update, async () => [
            (await import("jobs/update-package")).updatePackage,
          ]),
        ],
      ]),
    },
  ],
]);
