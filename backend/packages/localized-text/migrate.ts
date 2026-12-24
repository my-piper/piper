import mongo from "app/mongo";
import { convertLiveDeploys } from "packages/deploy";
import { titleConflict } from "packages/projects/titles";
import { toEnglish } from "./to-english";
import { sid } from "utils/string";
import { ProjectTitles } from "./project-titles";
import {
  changedFields,
  Converted,
  englishDocument,
  englishNode,
  englishNodePackage,
  TextChange,
} from "./to-plain-english";

/** What the migration tells about its work; nothing is kept in memory. */
export type MigrationReport = {
  /** A document with Localized Text, before it is written. */
  changed: (store: string, id: string, changes: TextChange[]) => void;
  /** A Project whose English title was taken or too short. */
  renamed: (id: string, wanted: string, title: string) => void;
  /** A tag whose colour is dropped: its English text has another one. */
  colorDropped: (tag: string, english: string) => void;
  /** A document someone else wrote meanwhile; the next run converts it. */
  skipped: (store: string, id: string) => void;
};

type Stored = Record<string, unknown> & { _id: string };
type Collection =
  | "projects"
  | "nodes"
  | "nodePackages"
  | "deploys"
  | "deployDrafts";

/**
 * Converts a collection's documents. A write is refused when a field of
 * `guards`, or with "written" any field it writes, changed since the document
 * was read.
 */
async function migrateCollection(
  name: Collection,
  convert: (document: Stored) => Converted<Stored>,
  guards: string[] | "written",
  apply: boolean,
  report: MigrationReport
) {
  for await (const found of mongo[name].find({}).sort({ _id: 1 })) {
    const document = found as Stored;
    const { plain, changes } = convert(document);
    if (changes.length === 0) {
      continue;
    }
    report.changed(name, document._id, changes);
    if (!apply) {
      continue;
    }
    const fields = changedFields(document, plain);
    const guarded = guards === "written" ? Object.keys(fields) : guards;
    const filter = {
      _id: document._id,
      ...Object.fromEntries(
        guarded.map((field) => [field, document[field] ?? null])
      ),
    };
    try {
      const { matchedCount } = await mongo[name].updateOne(filter, {
        $set: fields,
      });
      if (matchedCount === 0) {
        report.skipped(name, document._id);
      }
    } catch (e) {
      // the owner gave another Project this title meanwhile
      if (titleConflict(e) === e) {
        throw e;
      }
      report.skipped(name, document._id);
    }
  }
}

function ownerOf(project: object) {
  return (project as { createdBy?: { _id?: string } }).createdBy?._id ?? "";
}

async function readTitles() {
  const titles = new ProjectTitles();
  const projects = mongo.projects.find<{ title?: string }>(
    {},
    { projection: { title: 1, "createdBy._id": 1 } }
  );
  for await (const project of projects) {
    if (typeof project.title === "string") {
      titles.add(ownerOf(project), project.title);
    }
  }
  return titles;
}

/**
 * Converts a Project; its Pipeline's name follows the title it gets. An open
 * editor holds the old revision, so its next save is refused.
 */
function convertProject(
  project: Stored,
  titles: ProjectTitles,
  report: MigrationReport
): Converted<Stored> {
  const converted = englishDocument(project);
  const { plain, changes } = converted;
  if (changes.length === 0) {
    return converted;
  }
  const before = project.title;
  const wanted = plain.title;
  const pipeline = plain.pipeline as { name?: string } | undefined;
  if (
    typeof before === "string" &&
    typeof wanted === "string" &&
    before !== wanted
  ) {
    const title = titles.rename(ownerOf(project), before, wanted);
    if (title !== wanted) {
      report.renamed(project._id, wanted, title);
      plain.title = title;
      if (pipeline?.name === wanted) {
        pipeline.name = title;
      }
    }
  }
  plain.revision = sid();
  return converted;
}

/**
 * Gives a colour set by hand to the tag's English text. The colour already
 * set for that text wins, else that of the first raw tag.
 */
async function migrateTagColors(apply: boolean, report: MigrationReport) {
  const records = await mongo.tagColors.find({}).sort({ _id: 1 }).toArray();
  const tags = new Set(records.map(({ _id }) => _id));
  for (const { _id, color } of records) {
    const found = toEnglish(_id);
    if (!found || found.text === _id) {
      continue;
    }
    const { text, english } = found;
    report.changed("tagColors", _id, [
      { path: "_id", from: _id, to: text, english },
    ]);
    if (tags.has(text)) {
      report.colorDropped(_id, text);
    }
    tags.add(text);
    if (apply) {
      await mongo.tagColors.updateOne(
        { _id: text },
        { $setOnInsert: { color } },
        { upsert: true }
      );
      await mongo.tagColors.deleteOne({ _id });
    }
  }
}

/**
 * Rewrites the Localized Text of stored data to plain English (#958):
 * Projects, the Node catalog, tag colours, Drafts and every Deploy version
 * with the live copies. Launch history keeps its text (ADR 0027). Running it
 * again changes nothing. Without `apply` nothing is written.
 */
export async function migrateLocalizedText(
  apply: boolean,
  report: MigrationReport
): Promise<void> {
  // a Node Package release may change a Node and keep the Node's version
  await migrateCollection("nodes", englishNode, "written", apply, report);
  await migrateCollection(
    "nodePackages",
    englishNodePackage,
    ["version"],
    apply,
    report
  );
  const titles = await readTitles();
  await migrateCollection(
    "projects",
    (project) => convertProject(project, titles, report),
    ["revision"],
    apply,
    report
  );
  await migrateTagColors(apply, report);
  await migrateCollection(
    "deployDrafts",
    englishDocument,
    ["draftedAt"],
    apply,
    report
  );
  // of a stored version only the owner, in `project`, ever changes
  await migrateCollection(
    "deploys",
    englishDocument,
    ["project"],
    apply,
    report
  );
  await convertLiveDeploys(
    (address, live) => {
      const { plain, changes } = englishDocument(live);
      if (changes.length === 0) {
        return null;
      }
      report.changed("live deploys", address, changes);
      return plain;
    },
    apply,
    (address) => report.skipped("live deploys", address)
  );
}
