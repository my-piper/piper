import { VARIABLE_NAME } from "consts/core";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import { Delta, patch } from "jsondiffpatch/with-text-diffs";
import { Environment } from "models/environment";
import { Pipeline } from "models/pipeline";
import { Primitive } from "types/primitive";
import { decrypt, encrypt } from "./crypt-environment";
import { hide } from "./hide-environment";
import { pruneEnvironment } from "./prune-environment";
import { dropRevealedSecrets } from "./reveal-environment";
import { isSecretPlaceholder } from "./secret-placeholder";
import { renameV1Variables } from "./v1-variables";

/**
 * The Project Environment (ADR 0009): each Variable a Node of the Project
 * declares is either overridden with the Project's own value or bound to a
 * Global Variable. Stored Environments are encrypted; the client only ever
 * sees and edits the shown one, where Secret Variables are placeholders.
 *
 * Unlike the Global Environment (`global-environment.ts`), a Secret Variable
 * placeholder sent for a Project restores the stored value, and drops the
 * Variable when nothing is stored under it.
 */

function copy(environment: Environment) {
  return toInstance(toPlain(environment), Environment);
}

/** A stored Environment as the client sees it; the stored one is untouched. */
export function showProjectEnvironment(stored: Environment) {
  const shown = copy(stored);
  hide(shown);
  return shown;
}

/**
 * Checks the Bound Variables and drops the own value of each: a Bound
 * Variable is read only from the Global Variable it names.
 */
function applyBindings(environment: Environment) {
  const { bindings, variables } = environment;
  if (!bindings) {
    return;
  }
  for (const [name, bound] of bindings) {
    if (!VARIABLE_NAME.test(name)) {
      throw new DataError(`Can't bind invalid variable name ${name}`);
    }
    if (typeof bound !== "string" || !VARIABLE_NAME.test(bound)) {
      throw new DataError(`Variable ${name} is bound to an invalid name`);
    }
    variables?.delete(name);
  }
  environment.visible = environment.visible?.filter(
    (name) => !bindings.has(name)
  );
  if (bindings.size === 0) {
    delete environment.bindings;
  }
}

/**
 * Applies a client's jsondiffpatch delta, made against the shown Environment,
 * to a stored (encrypted) Project Environment, and returns the new stored
 * Environment. The order of the steps keeps secrets safe:
 *
 * 1. The delta applies to the shown Environment, never to a plain secret.
 * 2. Variables named as in Piper v1 take their current names on both sides.
 * 3. A placeholder restores the stored value.
 * 4. A Secret Variable made visible without a new value is dropped, then a
 *    Bound Variable drops its own value.
 * 5. Variables no Node of the pipeline declares are dropped.
 *
 * Throws a `DataError` for an invalid Environment or binding.
 */
export async function applyProjectDelta(
  stored: Environment | undefined,
  delta: Delta,
  pipeline: Pipeline | undefined
) {
  const current = stored
    ? copy(stored)
    : new Environment({ variables: new Map<string, Primitive>() });
  const shown = showProjectEnvironment(current);
  const forPatch = toPlain(shown);
  patch(forPatch, delta);

  const patched = toInstance(forPatch, Environment);
  await validate(patched);
  decrypt(current);
  // a placeholder under a v1 name keeps the value stored under either name
  renameV1Variables(current);
  renameV1Variables(
    patched,
    (name) => patched.variables?.get(name) !== shown.variables?.get(name)
  );
  const changed = new Set<string>();
  for (const [k, v] of patched.variables ?? new Map<string, Primitive>()) {
    if (isSecretPlaceholder(v)) {
      const secret = current.variables?.get(k);
      if (typeof secret === "string") {
        patched.variables.set(k, secret);
      } else {
        patched.variables.delete(k);
      }
    } else if (v !== shown.variables?.get(k)) {
      changed.add(k);
    }
  }
  dropRevealedSecrets(patched, current.visible, changed);
  applyBindings(patched);
  pruneEnvironment(patched, pipeline);

  encrypt(patched);
  return patched;
}

/**
 * Drops, in place, the Overridden and Bound Variables of a stored Project
 * Environment that no Node of the pipeline declares any more. Values stay
 * encrypted: pruning only drops names. Returns whether anything was dropped.
 */
export function pruneProjectEnvironment(
  stored: Environment,
  pipeline: Pipeline | undefined
) {
  return pruneEnvironment(stored, pipeline);
}
