import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { Environment } from "models/environment";
import { Primitive } from "types/primitive";
import { decrypt, encrypt } from "./crypt-environment";
import { hide } from "./hide-environment";
import { dropRevealedSecrets } from "./reveal-environment";
import { isSecretPlaceholder } from "./secret-placeholder";
import { renameV1Variables } from "./v1-variables";

/**
 * The Global Environment (ADR 0009): the one shared Environment, edited by
 * admins. Stored Environments are encrypted; everyone signed in sees the
 * shown one, where Secret Variables are placeholders.
 *
 * Unlike a Project Environment (`project-environment.ts`), an update is not a
 * delta but the Variables to set: a Secret Variable placeholder sent for one
 * is skipped, so the stored value stays, and is never dropped.
 */

function copy(environment: Environment) {
  return toInstance(toPlain(environment), Environment);
}

function empty() {
  return new Environment({ variables: new Map<string, Primitive>() });
}

/** A stored Environment as the client sees it; the stored one is untouched. */
export function showGlobalEnvironment(stored: Environment) {
  const shown = copy(stored);
  hide(shown);
  return shown;
}

/**
 * Applies an update to an Environment, both decrypted or both encrypted. A
 * placeholder keeps the stored value; `visible`, when sent, replaces the
 * Visible Variables. Variables named as in Piper v1 take their current names
 * on both sides first.
 */
function merge(to: Environment, from: Environment) {
  renameV1Variables(to);
  renameV1Variables(from);
  const changed = new Set<string>();
  for (const [k, v] of from.variables || new Map<string, Primitive>()) {
    if (!isSecretPlaceholder(v)) {
      to.variables.set(k, v);
      changed.add(k);
    }
  }
  if (from.visible) {
    const previouslyVisible = to.visible;
    to.visible = [...new Set(from.visible)];
    dropRevealedSecrets(to, previouslyVisible, changed);
  }
}

/**
 * Sets the Variables of an update (`variables` and, when sent, `visible`) on
 * a stored (encrypted) Global Environment, and returns the new stored one. A
 * Secret Variable made visible without a new value is dropped.
 */
export function applyGlobalUpdate(
  stored: Environment | undefined,
  update: Environment
) {
  const environment = stored ? copy(stored) : empty();
  decrypt(environment);
  merge(environment, copy(update));
  encrypt(environment);
  return environment;
}

/**
 * Sets one Variable on a stored (encrypted) Global Environment, as the admin
 * CLI does, and returns the new stored one. The value is encrypted before it
 * is merged, so it is stored as given, even when it reads like a placeholder.
 */
export async function setGlobalVariable(
  stored: Environment | undefined,
  name: string,
  value: string
) {
  const environment = stored ? copy(stored) : empty();
  const update = empty();
  update.variables.set(name, value);
  await validate(update);
  encrypt(update);
  merge(environment, update);
  return environment;
}
