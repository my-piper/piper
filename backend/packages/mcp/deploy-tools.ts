import { Deploy } from "models/deploy";
import { createHash } from "node:crypto";
import { deployInputs } from "./deploy-inputs";
import { inputSchema } from "./input-schema";
import { LAUNCH_TOOL_NAMES } from "./launch-tool-names";
import { outputSchema } from "./output-schema";
import { ToolAnnotations, ToolDefinition } from "./types";

/** A Deploy tool starts a launch that may reach any outside service. */
export const DEPLOY_TOOL_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  openWorldHint: true,
};

const SUFFIX_LENGTH = 8;

/** A listed Deploy's tool, with the Deploy a call of it launches. */
export type DeployTool = { tool: ToolDefinition; deploy: Deploy };

// the suffix that tells colliding Deploys apart: the address, not the `_id`,
// names one Deploy (`owner/x_y` and `owner_x_y` share an `_id`), and a hash of
// it stays the same for as long as the Deploy exists
function addressSuffix({ prefix, slug }: Pick<Deploy, "prefix" | "slug">) {
  return createHash("sha256")
    .update(`${prefix || ""}/${slug}`)
    .digest("hex")
    .slice(0, SUFFIX_LENGTH);
}

/**
 * The tool names of the listed Deploys, in their order: the slug, or
 * `<slug>__<suffix>` for every Deploy whose slug another listed Deploy or a
 * launch tool has, the suffix being 8 hex chars of a hash of its address.
 * Launch tool names hold no "__", so the names stay stable; a slug that reads
 * like another Deploy's suffixed name is suffixed too.
 */
export function toolNames(
  deploys: Pick<Deploy, "prefix" | "slug">[]
): string[] {
  const suffixed = (deploy: Pick<Deploy, "prefix" | "slug">) =>
    `${deploy.slug}__${addressSuffix(deploy)}`;

  const slugs = countOf(deploys.map(({ slug }) => slug));
  const names = deploys.map((deploy) =>
    slugs.get(deploy.slug) > 1 || LAUNCH_TOOL_NAMES.includes(deploy.slug)
      ? suffixed(deploy)
      : deploy.slug
  );

  const taken = countOf(names);
  const unique = names.map((name, i) =>
    taken.get(name) > 1 && name === deploys[i].slug
      ? suffixed(deploys[i])
      : name
  );
  if (countOf(unique).size < unique.length) {
    throw new Error("Deploy tool names collide");
  }
  return unique;
}

function countOf(values: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

/**
 * What a Deploy's tool says it does: the pipeline's description, or one built
 * from the Project's title and the inputs an agent passes.
 */
export function toolDescription(deploy: Deploy): string {
  const description = deploy.pipeline?.description?.trim();
  if (description) {
    return description;
  }

  const inputs = deployInputs(deploy).map(
    ([id, { type, required }]) =>
      `${id} (${[type, ...(required ? ["required"] : [])].join(", ")})`
  );
  return [
    `Runs the Piper pipeline "${toolTitle(deploy)}" and returns its outputs.`,
    inputs.length > 0 ? `Inputs: ${inputs.join(", ")}.` : "It takes no inputs.",
  ].join(" ");
}

/** A Deploy's tool title: its Project's title, or its slug without one. */
export function toolTitle({ project, slug }: Deploy): string {
  return project?.title || slug;
}

/** The tools of the listed Deploys, named so that no two share a name. */
export function deployTools(deploys: Deploy[]): DeployTool[] {
  const names = toolNames(deploys);
  return deploys.map((deploy, i) => ({
    deploy,
    tool: {
      name: names[i],
      title: toolTitle(deploy),
      description: toolDescription(deploy),
      inputSchema: inputSchema(deploy),
      outputSchema: outputSchema(deploy),
      annotations: { ...DEPLOY_TOOL_ANNOTATIONS },
    },
  }));
}
