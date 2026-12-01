---
name: migrate-core-v2
description: Migrate Script Nodes in pipeline YAMLs from core@1 or an older v1 prelude to core@2, awaiting only the child outputs each nested.run call reads.
argument-hint: <pipeline .yaml>...
disable-model-invocation: true
---

Migrate `$ARGUMENTS` (exported or prepared pipeline YAMLs; default
`tmp/piper-v1/prepared/*.yaml`) into `tmp/core-v2/out/<same name>`. Keep the
originals intact.

**Default scope is files only**: the migrated YAMLs, their scripts under
`tmp/core-v2/work/`, and a report. Changing live Projects or Deploys requires
the user to request it; then import each migrated YAML with regular Import
(see `.claude/skills/import-v1-pipeline/delivery.md`).

Every Node with a script ends as one of:

- **core@2 Script Node**: a script that imported `"registry:core@1/node.js"`
  imports `"registry:core@2/node.js"` (ADR 0010; core@2 is core@1 plus
  `outputs` on `nested.run`).
- **v1 prelude Node**: the block from `// Piper v1 compatibility` to
  `// End of Piper v1 compatibility.` is the current prelude of
  `backend/packages/pipelines/v1/v1-script.ts`, with the stand-ins the script
  needs.

and each of its `nested.run` call sites follows the rule in
[awaited-outputs.md](awaited-outputs.md).

## 1. Inventory

From `backend/` (the helper resolves `yaml`, `typescript` and the prelude from
there), scan the inputs, passing the pipeline of every child Deploy you have
and the Deploy of each call site whose slug is a runtime value, as the user or
the import report states it:

```sh
node --import=tsx ../.claude/skills/migrate-core-v2/core-v2.mjs scan \
  --child violations-detector-v5=<its pipeline.yaml> \
  --slug <node>=violations-detector-v5 <pipeline.yaml>...
```

Ask the user for a child pipeline (its Project or Deploy export) the scan
names but you don't have. Done when every listed call site has a known child
pipeline or is marked "child unknown" for the report.

## 2. Rewrite

Extract the scripts to migrate (older preludes come out already replaced):

```sh
node --import=tsx ../.claude/skills/migrate-core-v2/core-v2.mjs extract ../tmp/core-v2/work <pipeline.yaml>...
```

Edit each extracted script:

- Change `"registry:core@1/node.js"` to `"registry:core@2/node.js"`.
- Decide `outputs` per call site by [awaited-outputs.md](awaited-outputs.md),
  reading the call site itself, and add it to the `nested.run` options.
- Remove `visible()` where that file says to.

Change nothing else. Done when every extracted script imports core@2 or
carries the current prelude, and every call site has `outputs` or a reason it
has none.

## 3. Write and validate

```sh
node --import=tsx ../.claude/skills/migrate-core-v2/core-v2.mjs apply ../tmp/core-v2/work ../tmp/core-v2/out <pipeline.yaml>...
node --import=tsx tools/validate-prepared-pipelines.ts ../tmp/core-v2/out/*.yaml
```

The guard covers core@1/core@2 Script Nodes; it rejects a v1 prelude's
`DEFINITIONS` by design, so check prelude Nodes by loading their script as an
ES module and calling `run` (as `tests/unit/execution/v1-script.test.ts`
does). Re-run `scan` on the output: each call site shows the `outputs` you
gave it. Diff each output against its input: only imports, `outputs`,
`visible()` and preludes changed.

Done when the guard passes for every core Script Node file, every prelude
Node loads, and the diffs hold only those changes.

## 4. Report

List the output paths, and per call site: the child Deploy, the `outputs`
given, or why none (unclear read, child unknown, child pipeline unavailable).
Name every Deploy a runtime slug may start that must keep feeding the awaited
outputs, Nodes that keep `visible()`, and which external actions, if any, the
user requested and you performed.
