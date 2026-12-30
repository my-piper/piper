import { JobsQueue } from "app/queue";
import { JobsQueueOptions } from "app/queue/types";
import { minutesToMilliseconds, secondsToMilliseconds } from "date-fns";
import { ArchiveLaunchJob } from "models/jobs/archive-launch-job";
import { KeepLaunchFilesJob } from "models/jobs/keep-launch-files-job";
import { CheckPackageUpdatesJob } from "models/jobs/check-package-updates";
import { ProcessNodeJob } from "models/jobs/process-node-job";
import { RecordTestResultJob } from "models/jobs/record-test-result-job";
import { RecordLaunchInterruptedJob } from "models/jobs/record-launch-interrupted-job";
import { SaveNodeArtefactsJob } from "models/jobs/save-node-artefact";
import { SetLaunchErrorsJob } from "models/jobs/set-launch-errors-job";
import { SetLaunchInputsJob } from "models/jobs/set-launch-inputs-job";
import { SetLaunchOutputJob } from "models/jobs/set-launch-output-job";
import { UpdatePackageJob } from "models/jobs/update-package";
import { RunLaunchJob } from "models/run-launch";

type QueueSettings = { name: string; options: JobsQueueOptions };

// Name and options of each queue the metrics app reports saturation for
// (packages/monitoring/queue-gauges.ts), so it reads the configured
// concurrency and rate limit from the same place the workers do.
export const processNodeQueues = {
  rapid: {
    name: "process_rapid_nodes",
    options: {
      limiter: { max: 1000, duration: secondsToMilliseconds(5) },
      concurrency: 50,
      timeout: secondsToMilliseconds(5),
    },
  },
  regular: {
    name: "process_regular_nodes",
    options: {
      limiter: { max: 1000, duration: secondsToMilliseconds(5) },
      concurrency: 40,
      timeout: secondsToMilliseconds(45),
    },
  },
  deferred: {
    name: "process_deferred_nodes",
    options: {
      // Polls of external jobs (repeats) take most of this budget: about 370
      // per 2 min in Dec 2026, peaking above 400, so jobs waited for the next
      // window. The concurrency is what limits the load (#1066).
      limiter: { max: 1000, duration: minutesToMilliseconds(2) },
      concurrency: 20,
      timeout: minutesToMilliseconds(2),
    },
  },
  protracted: {
    name: "process_protracted_nodes",
    options: {
      // Repeats (polls) of long jobs take most of this budget; about 4× the
      // peak of Dec 2026 (~260 per 3 min), so the concurrency is what limits
      // the load (#1056).
      limiter: { max: 1000, duration: minutesToMilliseconds(3) },
      concurrency: 30,
      timeout: minutesToMilliseconds(5),
    },
  },
} satisfies Record<string, QueueSettings>;

export const runLaunchQueue = {
  name: "run_launch",
  options: {
    // Shared by every Launch's start and by the re-checks of Launches waiting
    // in a scope; a pass only reads Redis, so the limit is high (#1006).
    limiter: { max: 3000, duration: secondsToMilliseconds(10) },
    concurrency: 30,
  },
} satisfies QueueSettings;

// a Node's failure is reported by its error handler (applyFailure), which
// knows a user error from a fault of the app
function processNodeQueue({ name, options }: QueueSettings) {
  return new JobsQueue(name, ProcessNodeJob, {
    ...options,
    reportFailures: false,
  });
}

export const queues = {
  nodes: {
    process: {
      rapid: processNodeQueue(processNodeQueues.rapid),
      regular: processNodeQueue(processNodeQueues.regular),
      deferred: processNodeQueue(processNodeQueues.deferred),
      protracted: processNodeQueue(processNodeQueues.protracted),
    },
  },
  packages: {
    checkUpdates: new JobsQueue("packages_updates", CheckPackageUpdatesJob),
    update: new JobsQueue("update_package", UpdatePackageJob),
  },
  launches: {
    run: new JobsQueue(
      runLaunchQueue.name,
      RunLaunchJob,
      runLaunchQueue.options
    ),
    inputs: {
      set: new JobsQueue("set_launch_inputs", SetLaunchInputsJob, {
        limiter: { max: 100, duration: secondsToMilliseconds(10) },
        concurrency: 50,
        defaultJobOptions: {
          attempts: 1,
        },
      }),
    },
    artefacts: {
      save: new JobsQueue("save_node_artefacts", SaveNodeArtefactsJob, {
        limiter: { max: 100, duration: secondsToMilliseconds(10) },
        concurrency: 50,
        defaultJobOptions: {
          attempts: 3,
        },
      }),
    },
    outputs: {
      set: new JobsQueue("set_launch_output", SetLaunchOutputJob, {
        limiter: { max: 100, duration: secondsToMilliseconds(10) },
        concurrency: 50,
        defaultJobOptions: {
          attempts: 3,
        },
      }),
    },
    errors: {
      set: new JobsQueue("set_launch_errors", SetLaunchErrorsJob, {
        limiter: { max: 100, duration: secondsToMilliseconds(10) },
        concurrency: 50,
        defaultJobOptions: {
          attempts: 1,
        },
      }),
    },
    archive: new JobsQueue("archive_launch", ArchiveLaunchJob, {
      limiter: { max: 100, duration: secondsToMilliseconds(10) },
      concurrency: 20,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: "exponential", delay: secondsToMilliseconds(5) },
      },
    }),
    // the verdict on a Test Case once its Launch ended (ADR 0040)
    testResult: new JobsQueue("record_test_result", RecordTestResultJob, {
      limiter: { max: 100, duration: secondsToMilliseconds(10) },
      concurrency: 10,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: "exponential", delay: secondsToMilliseconds(5) },
      },
    }),
    files: {
      keep: new JobsQueue("keep_launch_files", KeepLaunchFilesJob, {
        limiter: { max: 100, duration: secondsToMilliseconds(10) },
        concurrency: 5,
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: "exponential", delay: secondsToMilliseconds(5) },
        },
      }),
    },
    interrupted: {
      record: new JobsQueue(
        "record_launch_interrupted",
        RecordLaunchInterruptedJob,
        {
          limiter: { max: 100, duration: secondsToMilliseconds(10) },
          concurrency: 50,
        }
      ),
    },
  },
};
