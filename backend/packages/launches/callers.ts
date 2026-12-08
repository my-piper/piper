import mongo from "app/mongo";
import { getLabel } from "utils/i18n";
import { DEFAULT_LANGUAGE } from "utils/locale";
import { Launch, LaunchCaller } from "models/launch";
import { User } from "models/user";
import { allowedProjects } from "packages/access/projects";

// the calling Project and Node of a Child Launch: the last of its callers,
// "<project>:<node>" (callerHop)
function lastHop(launch: Launch): { project: string; node: string } | null {
  const hop = launch.callers?.at(-1);
  if (!hop) {
    return null;
  }
  const at = hop.indexOf(":");
  return at > 0 ? { project: hop.slice(0, at), node: hop.slice(at + 1) } : null;
}

/**
 * Sets the `caller` of each Child Launch: the calling Project and Node, with
 * the Project's title when the user may open that Project; a Project the
 * user may not open keeps its title hidden (#784).
 */
export async function withCallers(
  user: User,
  launches: Launch[]
): Promise<Launch[]> {
  const hops = new Map(
    launches.flatMap((launch) => {
      const hop = lastHop(launch);
      return hop ? [[launch._id, hop] as const] : [];
    })
  );
  if (hops.size === 0) {
    return launches;
  }

  const ids = [...new Set([...hops.values()].map(({ project }) => project))];
  const allowed = await allowedProjects(user, ids, "view");
  const titles = new Map<string, string>();
  if (allowed.size > 0) {
    const projects = await mongo.projects
      .find<{
        _id: string;
        title?: string;
      }>({ _id: { $in: [...allowed] } }, { projection: { _id: 1, title: 1 } })
      .toArray();
    for (const { _id, title } of projects) {
      if (title) {
        titles.set(_id, getLabel(title, DEFAULT_LANGUAGE));
      }
    }
  }

  for (const launch of launches) {
    const hop = hops.get(launch._id);
    if (hop) {
      launch.caller = new LaunchCaller({
        ...hop,
        title: titles.get(hop.project),
      });
    }
  }
  return launches;
}
