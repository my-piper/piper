import { toInstance, toPlain } from "utils/transform";
import isEmpty from "lodash/isEmpty";
import isEqual from "lodash/isEqual";
import isPlainObject from "lodash/isPlainObject";
import omitBy from "lodash/omitBy";
import { Deploy } from "models/deploy";
import { DeployDraft } from "models/deploy-draft";
import { ChangedPart, DraftChanges } from "models/draft-changes";
import { Environment } from "models/environment";
import { Pipeline } from "models/pipeline";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { withUserNames } from "packages/users/user-names";
import { DeployAddress } from "./address";
import { addressOf, view } from "./deploys";
import { draftOf, viewDraft, withTests } from "./drafts";
import { deployStore as store } from "./mongo-redis-store";

// What a Deploy Draft changes (#1122): the Draft beside the current version
// at its address, for whoever reviews it before it is published.

type Plain = Record<string, unknown>;

/**
 * Plain data without the entries that hold nothing: Mongo may store an unset
 * field as null, which means the same as a missing one.
 */
function withoutUnset(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutUnset);
  }
  if (!isPlainObject(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value as Plain)
      .filter(([, entry]) => entry !== null && entry !== undefined)
      .map(([key, entry]) => [key, withoutUnset(entry)])
  );
}

function plainOf(model: object | undefined): object {
  return withoutUnset(toPlain(model ?? {})) as object;
}

/**
 * A Pipeline without what only places it on the canvas: the viewport and the
 * groups, and where and how big its Nodes, inputs and outputs are shown.
 */
function withoutLayout(pipeline: Pipeline | undefined): Pipeline {
  const shown = toInstance(toPlain(pipeline ?? {}), Pipeline);
  delete shown.layout;
  const placed: { arrange?: unknown }[] = [
    ...(shown.inputs?.values() ?? []),
    ...(shown.outputs?.values() ?? []),
  ];
  for (const node of shown.nodes?.values() ?? []) {
    placed.push(node, ...(node.outputs?.values() ?? []));
  }
  for (const item of placed) {
    delete item.arrange;
  }
  return shown;
}

/** `value` with the keys it shares with `model` in the model's order, first. */
function inOrderOf(model: unknown, value: unknown): unknown {
  if (Array.isArray(model) && Array.isArray(value)) {
    return value.map((item, index) => inOrderOf(model[index], item));
  }
  if (!isPlainObject(model) || !isPlainObject(value)) {
    return value;
  }
  const from = model as Plain;
  const to = value as Plain;
  const keys = new Set([
    ...Object.keys(from).filter((key) => Object.hasOwn(to, key)),
    ...Object.keys(to),
  ]);
  return Object.fromEntries(
    [...keys].map((key) => [
      key,
      inOrderOf(Object.hasOwn(from, key) ? from[key] : undefined, to[key]),
    ])
  );
}

function compare(current: object, draft: object): ChangedPart {
  return new ChangedPart({
    changed: !isEqual(current, draft),
    current,
    draft: inOrderOf(current, draft) as object,
  });
}

/**
 * The Secret Variables both Environments set, to different values. Equal
 * values are encrypted equally, so nothing is decrypted.
 */
function changedSecrets(
  current: Environment | undefined,
  draft: Environment | undefined
): string[] {
  const visible = new Set([
    ...(current?.visible ?? []),
    ...(draft?.visible ?? []),
  ]);
  return [...(draft?.variables ?? [])]
    .filter(([name, value]) => {
      const before = current?.variables?.get(name);
      return (
        !visible.has(name) &&
        typeof value === "string" &&
        typeof before === "string" &&
        value !== before
      );
    })
    .map(([name]) => name);
}

/** The inputs callers must send to the Draft but not to the current version. */
function newlyRequired(current: Deploy, draft: DeployDraft): string[] {
  if (current.strictInputs || !draft.strictInputs) {
    return [];
  }
  return [...(draft.pipeline?.inputs ?? [])]
    .filter(([, input]) => input.required)
    .map(([name]) => name);
}

/** The current version at the address of a Project's Draft, whole. */
async function currentOf(
  projectId: string,
  address: DeployAddress
): Promise<Deploy | null> {
  const at = await store.getAddress(addressOf(address));
  if (!at?.current || at.project !== projectId) {
    return null;
  }
  return await store.getVersion(at.current);
}

/**
 * What a Draft of a Project the user may view changes against the current
 * version at its address: its Pipeline without the layout, its launch request
 * and its Environment, where Secret Variables are placeholders and those that
 * differ are named. A Draft at an address with no Deploy changes nothing yet:
 * only the Draft is returned.
 */
export async function getDraftChanges(
  currentUser: User | undefined,
  projectId: string,
  address: DeployAddress
): Promise<DraftChanges> {
  await loadProject(currentUser, projectId, "view");
  // with its tests: the dialog publishes the Draft it shows (ADR 0040)
  const [draft] = await withUserNames(
    await withTests([await draftOf(projectId, address)])
  );
  const shownDraft = viewDraft(draft);
  const row = new DeployDraft({
    ...shownDraft,
    pipeline: undefined,
    launchRequest: undefined,
    environment: undefined,
  });
  const current = await currentOf(projectId, address);
  if (!current) {
    return new DraftChanges({ draft: row });
  }

  const pipeline = compare(
    plainOf(withoutLayout(current.pipeline)),
    plainOf(withoutLayout(draft.pipeline))
  );
  const launchRequest = compare(
    plainOf(current.launchRequest),
    plainOf(draft.launchRequest)
  );
  const secrets = changedSecrets(current.environment, draft.environment);
  // an Environment that sets nothing is the same as none
  const environment = compare(
    omitBy(plainOf(view(current).environment), isEmpty),
    omitBy(plainOf(shownDraft.environment), isEmpty)
  );
  environment.changed ||= secrets.length > 0;

  const { _id, version, deployedAt } = current;
  return new DraftChanges({
    draft: row,
    current: new Deploy({ _id, version, deployedAt }),
    pipeline,
    launchRequest,
    environment,
    secrets,
    layoutOnly:
      ![pipeline, launchRequest, environment].some((part) => part.changed) &&
      !isEqual(plainOf(current.pipeline), plainOf(draft.pipeline)),
    requiredInputs: newlyRequired(current, draft),
  });
}
