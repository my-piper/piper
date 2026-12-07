# Node Package scripts

Each node folder in a Package Archive contains `schema.yaml`. Script source
belongs in the adjacent `script.js`; a `script` field in `schema.yaml` is rejected.
Piper generates `registry:<package>@<version>/<node>/script.js` for the published
Node Definition.

A schema may instead supply `scriptUrl`:

```yaml
title: Echo
scriptUrl: https://cdn.jsdelivr.net/gh/my-piper/piper-nodes@v2.0.4/nodes/echo/script.js
```

An explicit `scriptUrl` takes precedence over `script.js`, which may then be
omitted. Like remote imports in an archive, it must use HTTPS, a supported Deno
module host, and a pinned version or commit. Empty and null URLs are errors.
The published Node Definition stores the selected reference in its existing
`script` field. Stored Pipelines and the separate YAML package import format
keep their existing representation.

The pipeline node's script editor shows source, including for registry and URL
references. Only users with the editor role and admins can load source through the authenticated
backend endpoint. Remote source requests are bounded and do not follow redirects.
Loading failures show an error and leave saving disabled.

Saving without changing the source keeps the original reference, including when
only the execution type changes. Saving edited source creates a Script Override
for that pipeline node. Relative imports,
re-exports, literal dynamic imports and `import.meta.url` are resolved against
the original module. For a registry module they become host-free references
into the same package version (`"registry:artworks@3/node.js"`), which the
backend points at `REGISTRY_URL` when it sends the script to Deno (any quoted
`registry:<package>@<version>/<path>` string in inline code is resolved this
way); an import that leaves the package version is a save error. For a remote module they
become absolute URLs. Computed dynamic imports cannot be safely resolved and
produce a save error. Comments and ordinary string values are preserved.

Overrides of registry modules therefore stay portable across environments, like
unedited references. Overrides saved before this carry the registry host of the
environment they were edited in: `npm run cli -- pipelines registry-imports`
reports them in projects and deploys, and `--apply` rewrites them (`--host`
adds other old registry hosts). Launch history in Mongo and launches running in
Redis keep their copies: nothing reruns the former, and the latter run while
the old host is reachable.

## The built-in `core` package

Piper ships the `core` package in its image (ADR 0010), so an inline script
imports it without an upload: `"registry:core@<version>/node.js"`. A released
version never changes.

| Version  | Holds                                                                                           |
| -------- | ----------------------------------------------------------------------------------------------- |
| `core@1` | `next`, `repeat`, the error classes and `throwError`, `createNested`, `httpClient`, `download`. |
| `core@2` | `core@1`, plus `outputs` on `createNested`'s `nested.run`.                                      |
| `core@3` | `core@2`, plus `UserError` and `throwError.user`.                                               |

### User errors

A script throws `UserError` (`throwError.user(message, details?)`, `core@3`)
when the user's input, or what was made from it, is rejected: moderation blocked
a generated image, an input is unusable. The Node fails without a retry, like a
`FatalError`, but Piper doesn't report it to Sentry, and its row in ClickHouse
`pipeline_errors` has `kind = 'user'`. Every other error is a fault of the app
(a script bug, a misconfigured node, an external service that is down) and is
reported. Piper recognises the error by its `code`, `"USER_ERROR"`, so a script
that defines its own class with that code works too. A Child Launch that failed
with a user error fails its parent's node with one.

### Child Launches

`nested.run(slug, { inputs, outputs })` in `core@2` asks for a Child Launch
that awaits only the named pipeline outputs: the child finishes once those
have values, and its remaining nodes are stopped. Without `outputs` (and in
`core@1`), it finishes once every pipeline output fed by a Flow has a value.
`outputs` must be a non-empty list of outputs the Deploy feeds by a Flow, or the
node fails before any child starts (`docs/run-pipeline-from-pipeline.md`).

```js
import { createNested, next, repeat } from "registry:core@2/node.js";

export async function run({ inputs, children }) {
  const { nested, launches } = createNested(children);
  const { _id } = await nested.run("violations", {
    inputs: { image: inputs.image },
    outputs: ["siglip2"],
  });
  if (launches.length > 0) return { __type: "launch", launches, delay: 3000 };
  const { outputs } = await nested.state(_id);
  if (!outputs.has("siglip2")) return repeat({ delay: 3000 });
  return next({ outputs: { score: outputs.get("siglip2") } });
}
```
