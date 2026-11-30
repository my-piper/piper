import { toInstance } from "core-kit/packages/transform";
import { NotFoundError } from "core-kit/types/errors";
import { Deploy } from "models/deploy";
import { Launch, LaunchDeploy } from "models/launch";
import { User } from "models/user";
import { LaunchIntent, loadLaunch } from "packages/access/launches";

// what of a stored Launch the launch tools read
const LAUNCH_FIELDS = {
  launchedAt: 1,
  deploy: 1,
  parent: 1,
  comment: 1,
  errors: 1,
  outputs: 1,
  cursor: 1,
} as const;

/** The address of a Deploy as a Launch records it. */
export function deployAddress({
  prefix,
  slug,
}: Pick<Deploy, "prefix" | "slug">): LaunchDeploy {
  return new LaunchDeploy({ prefix: prefix || null, slug });
}

/** Whether a Launch recorded that Deploy as the one it was started from. */
export function startedFrom(
  launch: Pick<Launch, "deploy">,
  deploy: Pick<Deploy, "prefix" | "slug">
): boolean {
  const { prefix, slug } = deployAddress(deploy);
  return (
    !!launch.deploy &&
    (launch.deploy.prefix || null) === prefix &&
    launch.deploy.slug === slug
  );
}

/**
 * Loads a Launch a launch tool may reach for the intent (ADR 0015): on `/mcp`
 * (no `deploy`) every Launch `loadLaunch` lets the user see, on a per-Deploy
 * URL only the user's own Launches of that Deploy. Any other Launch, and a
 * missing one, throws NotFoundError `Launch <id> is not found`. The Launch
 * comes without its pipeline and environment.
 */
export async function findLaunch(
  user: User,
  deploy: Deploy | undefined,
  launchId: string,
  intent: LaunchIntent
): Promise<Launch> {
  const missing = new NotFoundError(`Launch ${launchId} is not found`);
  let stored: object & { launchedBy?: { _id?: string } };
  try {
    stored = await loadLaunch<object>(user, launchId, intent, LAUNCH_FIELDS);
  } catch (err) {
    if (err instanceof NotFoundError) {
      throw missing;
    }
    throw err;
  }

  const launch = toInstance(stored, Launch);
  if (
    deploy &&
    (stored.launchedBy?._id !== user._id || !startedFrom(launch, deploy))
  ) {
    throw missing;
  }
  return launch;
}
