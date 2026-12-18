import mongo from "app/mongo";
import { Zip, ZipDeflate, strToU8 } from "fflate";
import { Project } from "models/project";
import { User } from "models/user";
import { loadProject } from "packages/access";
import { toInstance, toPlain } from "utils/transform";
import * as YAML from "yaml";
import { ProjectsQuery, projectsFilter } from "./list-projects";

/** What a Project's export holds: the Pipeline and its Launch request. */
const EXPORTED_FIELDS = { title: 1, pipeline: 1, launchRequest: 1 } as const;

export type ExportedFile = { fileName: string; text: string };

export type ExportedArchive = {
  fileName: string;
  /** The zip's bytes, read as the Projects are read. */
  chunks: AsyncIterable<Uint8Array>;
};

/**
 * A Project as Pipeline Import reads it back: the Pipeline as YAML, then a
 * `------` line and the Launch request as JSON. The Environment stays out:
 * it holds secrets, and an import has no place for it.
 */
export function projectFileText({ pipeline, launchRequest }: Project) {
  const yaml = YAML.stringify(toPlain(pipeline));
  if (!launchRequest) {
    return yaml;
  }
  return `${yaml}------\n${JSON.stringify(toPlain(launchRequest), null, 2)}\n`;
}

/**
 * A file name from a title: characters a file system refuses become `_`, and
 * the name never starts with a dot.
 */
export function fileBaseName(title: string) {
  const base = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "_")
    .replace(/^\.+/, "_")
    .trim();
  return base || "project";
}

/**
 * Hands out a distinct `<title>.yaml` per Project of one archive, numbered
 * from `(2)` on a clash; names compare ignoring case, as file systems do.
 */
export function uniqueFileNames() {
  const taken = new Set<string>();
  return (title: string) => {
    const base = fileBaseName(title);
    for (let n = 1; ; n++) {
      const name = `${n === 1 ? base : `${base} (${n})`}.yaml`;
      if (!taken.has(name.toLowerCase())) {
        taken.add(name.toLowerCase());
        return name;
      }
    }
  };
}

/** One Project the user may open, as a file Pipeline Import reads. */
export async function exportProject(
  currentUser: User,
  _id: string
): Promise<ExportedFile> {
  const project = await loadProject(currentUser, _id, "view", EXPORTED_FIELDS);
  return {
    fileName: `${fileBaseName(project.title)}.yaml`,
    text: projectFileText(project),
  };
}

async function* zipped(
  projects: AsyncIterable<object>
): AsyncGenerator<Uint8Array> {
  // fflate's Zip and ZipDeflate work synchronously: each call below has
  // emitted its bytes into `ready` by the time it returns
  const ready: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) {
      throw error;
    }
    ready.push(chunk);
  });
  const fileName = uniqueFileNames();

  for await (const stored of projects) {
    const project = toInstance(stored, Project);
    const file = new ZipDeflate(fileName(project.title), { level: 6 });
    zip.add(file);
    file.push(strToU8(projectFileText(project)), true);
    yield* ready.splice(0);
  }
  zip.end();
  yield* ready.splice(0);
}

/**
 * Every Project the user may open that matches the projects list's filters,
 * newest first, as a zip of one importable file per Project.
 */
export async function exportProjects(
  currentUser: User,
  query: Omit<ProjectsQuery, "cursor" | "limit">,
  now = new Date()
): Promise<ExportedArchive> {
  const filter = await projectsFilter(currentUser, query);
  const projects = mongo.projects
    .find(filter, { projection: EXPORTED_FIELDS })
    .sort({ cursor: -1 });
  return {
    fileName: `piper-projects-${now.toISOString().slice(0, 10)}.zip`,
    chunks: zipped(projects),
  };
}
