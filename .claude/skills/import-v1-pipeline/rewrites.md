# v1 rewrite rules

Preserve flow endpoints and port contracts while applying every relevant code
rewrite. Editor metadata repairs are specified in the main skill. Record each
behavior change (not each edit) in the report.

## n8n

n8n is gone. Delete every call to an n8n host together with the code that
exists only to feed it: in Duo's `moderate_input_image` and
`moderate_output_image`, the whole `try { … httpClient(… n8n.artworks.ai/webhook/blocked-images …) } catch {}`
block and the `N8N_USER`/`N8N_PASSWORD` reads and declarations. The logic
around it (`blockedBy` → `FatalError`) stays as it is. Removing the
notification is not a behaviour change worth reporting beyond one line.

## costs

Billing is gone, and nothing reads costs any more. Delete all of it:

- a node script's `costs` function (v1 exported it as
  `export async function costs() { … }`) and every call to it;
- the `costs` key in a returned result (`next({ outputs, costs: costs(…) })`
  becomes `next({ outputs })`). Left in place, the async `costs()` puts a
  Promise into the result, and piper-deno's Worker fails with
  `#<Promise> could not be cloned`;
- the node's `costs` field;
- the pipeline-level `script` when it only exports `costs`, as v1 pipelines do.

Catalog nodes keep their own `costs`; only ported scripts change. Removing
costs is not a behaviour change worth reporting.

## sharp

Keep `sharp`. piper-deno grants `--allow-ffi` and loads its pinned
`npm:sharp` for the bare specifier, but only in Worker isolation (piper-deno
ADR 0002): never mark a Node that uses it `isolated: true`. Rewrite only the
v1 loading and the byte types:

```js
import sharp from "sharp";
const image = sharp(data); // Buffer from core's download()
```

`require('sharp')` becomes the import, and a `Buffer` result
(`.toBuffer()`) is used as it is or passed to `Buffer`-free code as a
`Uint8Array`. Sizing, `fit`, `withoutEnlargement`, `.rotate()`, `.blur()`,
`.composite()` and encoder options stay as v1 wrote them.

A Node that decodes large images is memory-bound: a Node that resizes several
images (Duo's `prepare_images`) should keep only one decoded image at a time.

## form-data, openai

- `require('form-data')` → the global `FormData` with
  `form.append('images', new Blob([bytes], { type: 'image/jpeg' }), 'image.jpg')`;
  drop its manual multipart headers and let `fetch` set the boundary.
- `require('openai')` → a direct `fetch` to the same endpoint the client
  called (`POST <baseURL>/chat/completions`, `Authorization: Bearer <key>`),
  keeping the request body the script built. This adds no dependency.

## artworks

v1's built-in `artworks` module is the published artworks package's client
(source: `nodes/artworks/utils.js` in the catalog, `$PIPER_NODES_DIR`). Let it
run the task: `createTask` posts and answers the first repeat, `checkTask`
answers the task data, or `{ __repeat }` while it runs, and itself cancels and
throws a `TimeoutError` after `maxAttempts` and a `FatalError` for a failed,
canceled or unknown task. Pass the Node's own interval and attempt budget:

```js
import { next } from "registry:core@2/node.js";
import { ArtWorks } from "registry:artworks@<N>/utils.js";

const artworks = new ArtWorks(env, { checkInterval: 3_000, maxAttempts: 20 });
if (!state) return await artworks.createTask(payload);
const results = await artworks.checkTask(state);
if ("__repeat" in results) return results.__repeat;
return next({ outputs: { image: results.images[0].url } });
```

This replaces v1's hand-written loop (`createTask` + `checkState`, attempt
counters, cancel on timeout) and its `ARTWORKS_*` presence checks: the client
requires `ARTWORKS_USER` and `ARTWORKS_PASSWORD` and defaults the URL, which
`ARTWORKS_URL` replaces when set (tests point it at a mock). Errors are
classified by their `code`, so v1's `catch (e) { if (e instanceof
ArtWorksError) throw new FatalError(e.message) }` goes too.

State a later poll still needs (labels to map back, a fallback queue, a phase)
rides on the repeat the client answers:

```js
const started = await artworks.createTask(payload);
return { ...started, state: { ...started.state, queue } };
// …
const { __repeat } = results;
return { ...__repeat, state: { ...__repeat.state, queue: state.queue } };
```

A fallback (GPU → CPU, fast → plain) catches the error `checkTask` throws,
by its `code`, and starts the next variant with `createTask`; it rethrows when
none is left. Payloads stay as v1 wrote them; the client adds `priority: 1`
unless the payload sets one. Declare `ARTWORKS_USER`, `ARTWORKS_PASSWORD` and
`ARTWORKS_URL`.

## Dynamic require

`require(name)` with a computed name (Extend Video's `image_to_video`, WAN's
`image_to_video`) can't be read statically. Read the code that builds
`name`, list every module it can name, and rewrite each case by the rules
above. If a case can't be resolved, stop and ask.

## Environment

- Current Nodes read `env.variables` as a plain object: `env.variables.get('X')`
  becomes `env.variables.X`. Add `env` to the invocation payload destructuring
  and pass it to helpers explicitly; renaming a global read is insufficient.
  Declare every consumed name in the node's inline `environment`, with type
  and description. Retain those
  declarations for regular Import and remove obsolete declaration `scope`
  fields. Do not embed the v1 importer's empty Environment stand-in.
- `env.scope` is also a plain object. Rewrite `env.scope.get('X')` to
  `env.scope.X`. Where `=== 'user'` identifies personal credentials to skip
  billing, use `=== 'pipeline'` for a Project override. The current values
  are `global` and `pipeline`; inspect other scope-dependent branches for
  their intended behavior. Check installed catalog scripts too: adopting a
  Definition does not repair its script.
- v1 names map as `backend/packages/environment/v1-variables.ts` maps them:
  `OPEN_PAAS_USER` → `ARTWORKS_USER`, `OPEN_PAAS_PASSWORD` → `ARTWORKS_PASSWORD`,
  `PAAS_BASE_URL` → `ARTWORKS_URL`. List any other Variable the report must
  ask a person to set.
- Externalize embedded credentials into declared Variables, including HAL9
  Basic auth as `HAL9_USER` / `HAL9_PASSWORD`. Report values the user must set;
  keep source credentials out of generated code, logs and fixtures.
- Each declared name defaults to the Global Variable of the same name. A
  Project can bind it to another Global name or override it with its own
  value. Missing Global bindings stay unset; saving the Project removes
  Environment entries no Node declares. Put personal credentials on the
  Project that needs them; only admins edit the Global Environment.
- Configure required values before deploying. A Deploy freezes Project
  overrides and binding targets, then reads Global values when launched.
  Deploys and Child Launches use these values regardless of caller, so an
  override is used for every caller. User Environments no longer exist;
  never assume a caller supplies their own credentials.

## v1 globals

v1 ran scripts in a `node:vm` context whose globals current scripts import from
the built-in core package instead (ADR 0010). Import each name the script uses
from `"registry:core@2/node.js"` and call it directly: delete every
`const { … } = DEFINITIONS;`, write `NextNode.from(x)` as `next(x)`,
`RepeatNode.from(x)` as `repeat(x)` and `DEFINITIONS.FatalError` as
`FatalError`:

```js
import {
  next,
  repeat,
  FatalError,
  TimeoutError,
} from "registry:core@2/node.js";
```

When the script declares its own `next` or `repeat` (a variable, parameter or
helper, such as WAN's `const repeat = (softError) => …`), import that one as
`next as nextNode` or `repeat as repeatNode` and call the alias, so the
script's own name keeps its meaning.

| v1 global                                      | in a current script                                                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEFINITIONS.NextNode` / `RepeatNode` / errors | core's `next`, `repeat` and error classes, as above                                                                                                           |
| `httpClient` (an axios instance)               | core's `httpClient`: same config, `.get`/`.post`/… shortcuts, `{ status, headers, data }`, axios-shaped errors, `validateStatus`                              |
| `download(url)`                                | core's `download`: `{ mimeType, data }` with a Buffer, v1's headers; an `application/octet-stream` answer keeps that type, where v1 relabelled it `video/mp4` |
| `nested.run` / `nested.state`                  | core's `createNested`, wrapped as below                                                                                                                       |
| `Buffer`                                       | `import { Buffer } from "node:buffer"`                                                                                                                        |
| `message(text)`                                | `console.log(text)`: Node logs replace pipeline messages; report the change                                                                                   |
| `env.variables` / `env.scope`                  | `env` from the invocation, see Environment                                                                                                                    |
| `useTempFolder`, `launch`, `NODE_ENV`          | no equivalent: stop and ask                                                                                                                                   |

`nested` becomes Child Launch instructions (ADR 0001). Wrap v1's `run` so each
invocation gets its own bookkeeping:

```js
import { createNested } from "registry:core@2/node.js";
async function v1Run({ nested, ...payload }) {
  /* v1's run, reading nested from here */
}
export async function run(payload) {
  const { nested, launches } = createNested(payload.children);
  const result = await v1Run({ ...payload, nested });
  return launches.length > 0
    ? { __type: "launch", launches, delay: result?.delay }
    : result;
}
```

Give each `nested.run` call the `outputs` the script reads, by the rule in
[../migrate-core-v2/awaited-outputs.md](../migrate-core-v2/awaited-outputs.md):
`nested.run(endpoint, { inputs: { image }, outputs: ["siglip2_labels", "siglip2_details"] })`.
`nested.state` answers a child's outputs once it is finished, and a child
finishes on its awaited outputs; without `outputs` it waits for every output
fed by a Flow, which a child that skips branches never sets (Violations V5
asked for `siglip2` alone never sets its Hive, HAL9 or faces outputs). A call
site the rule leaves without `outputs` keeps v1's partial outputs through the
`visible()` wrapper that file describes; report it. Test a finished child and,
for `visible()`, a running child with partial outputs.

A child's key is the order of its `nested.run` call, so the script must make
the same calls on every run until its children exist; v1's start-then-poll
pattern does.

core's `download` and `httpClient` answer bytes as a `Buffer`, as v1 did, so
`data.toString("utf8")` and `.toString("base64")` keep working. Bytes from
`fetch` itself are a `Uint8Array`: decode those with `TextDecoder` and
`Buffer.from(bytes)` before Buffer-style calls.
