// Finds what a core@2 migration has to decide in pipeline YAMLs, and moves
// scripts between the YAMLs and a work folder. Run from backend/, which
// resolves `yaml`, `typescript` and the v1 prelude:
//
//   node --import=tsx ../.claude/skills/migrate-core-v2/core-v2.mjs scan \
//     [--child <slug>=<child pipeline.yaml>]... [--slug <node>=<slug>]... <pipeline.yaml>...
//
// `--child` gives the pipeline a child Deploy runs; `--slug` names the Deploy
// a Node's call site starts when its slug is a runtime value (an input
// without a default) and the user or the import report states it.
//   node --import=tsx ../.claude/skills/migrate-core-v2/core-v2.mjs extract <work dir> <pipeline.yaml>...
//   node --import=tsx ../.claude/skills/migrate-core-v2/core-v2.mjs apply <work dir> <out dir> <pipeline.yaml>...
//
// `scan` only reports: the `outputs` it proposes are a starting point for a
// reviewed decision, never written by it. `extract` writes the script of each
// Node that needs migrating to <work dir>/<pipeline>/<node>.js. `apply` writes
// each pipeline to <out dir>/<same name> with the scripts from <work dir> and
// every older v1 prelude replaced by the current one; originals stay intact.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(path.join(process.cwd(), "package.json"));
const { parse, parseDocument } = require("yaml");
const ts = require("typescript");
const { v1Prelude, PRELUDE_START, PRELUDE_END } = await import(
  pathToFileURL(path.resolve("packages/pipelines/v1/v1-script.ts")).href
);

const CORE_1 = /["']registry:core@1\/node\.js["']/;

// a pipeline file's work folder name: "Violations On Video V3 (PROD).yaml" →
// "violations-on-video-v3-prod"
function folder(file) {
  return path
    .basename(file, path.extname(file))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function hasPrelude(script) {
  return script.includes(PRELUDE_START) && script.includes(PRELUDE_END);
}

// the script with its v1 prelude (if any) replaced by the current one
function refreshPrelude(script) {
  if (!hasPrelude(script)) return script;
  const start = script.indexOf(PRELUDE_START);
  const end = script.indexOf(PRELUDE_END) + PRELUDE_END.length;
  const body = script.slice(end);
  return script.slice(0, start) + v1Prelude(body).trimEnd() + body;
}

function needsMigration(script) {
  return (
    CORE_1.test(script) ||
    /\bnested\.run\s*\(/.test(script) ||
    (hasPrelude(script) && refreshPrelude(script) !== script)
  );
}

function isNestedCall(node, method) {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === method &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "nested"
  );
}

function unwrap(node) {
  while (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node)) {
    node = node.expression;
  }
  return node;
}

/**
 * The nested.run call sites of a script and the child outputs it reads. A
 * read is clear only as `<outputs>.get("<literal>")` or `.has("<literal>")`
 * on the `outputs` of a nested.state result; any other use makes it unclear.
 */
function analyse(script) {
  // a v1 prelude's own nested helpers are no reads of the script
  // (and the 1-based line of the first analysed line)
  const prelude = hasPrelude(script);
  const offset = prelude
    ? script.slice(0, script.indexOf(PRELUDE_END)).split("\n").length
    : 1;
  if (prelude) script = script.slice(script.indexOf(PRELUDE_END));
  const line = (source, node) =>
    source.getLineAndCharacterOfPosition(node.getStart()).line + offset;
  const source = ts.createSourceFile(
    "node.js",
    script,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const runs = [];
  const outputVars = new Set();
  const stateVars = new Set();
  const unclear = [];
  const reads = new Set();

  function bindState(binding, at) {
    if (ts.isIdentifier(binding)) {
      stateVars.add(binding.text);
    } else if (ts.isObjectBindingPattern(binding)) {
      for (const element of binding.elements) {
        const key = (element.propertyName ?? element.name).getText(source);
        if (key === "outputs" && ts.isIdentifier(element.name)) {
          outputVars.add(element.name.text);
        }
        if (element.dotDotDotToken) {
          unclear.push(`line ${at}: rest of a nested.state result`);
        }
      }
    }
  }

  function collect(node) {
    if (isNestedCall(node, "run")) {
      const [slug, options] = node.arguments;
      const outputs =
        options && ts.isObjectLiteralExpression(options)
          ? options.properties.find(
              (p) => p.name?.getText(source) === "outputs",
            )
          : undefined;
      runs.push({
        line: line(source, node),
        slug: slug?.getText(source) ?? "",
        outputs: outputs?.getText(source) ?? null,
      });
    }
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      isNestedCall(unwrap(node.initializer), "state")
    ) {
      bindState(node.name, line(source, node));
    } else if (isNestedCall(node, "state")) {
      const parent = node.parent;
      if (
        !(
          ts.isAwaitExpression(parent) &&
          ts.isVariableDeclaration(parent.parent)
        )
      ) {
        unclear.push(
          `line ${line(source, node)}: nested.state result not bound to a name`,
        );
      }
    }
    ts.forEachChild(node, collect);
  }
  collect(source);

  function readOf(node) {
    // <outputs>.get("x") / <outputs>?.has("x")
    const parent = node.parent;
    if (
      ts.isPropertyAccessExpression(parent) &&
      parent.expression === node &&
      ["get", "has"].includes(parent.name.text) &&
      ts.isCallExpression(parent.parent) &&
      parent.parent.expression === parent
    ) {
      const [arg] = parent.parent.arguments;
      if (arg && ts.isStringLiteralLike(arg)) return arg.text;
    }
    return null;
  }

  function uses(node) {
    const parent = node.parent;
    if (
      ts.isIdentifier(node) &&
      // a declared name or a property name is no use of the variable
      !(
        (ts.isBindingElement(parent) ||
          ts.isVariableDeclaration(parent) ||
          ts.isPropertyAssignment(parent)) &&
        parent.name === node
      ) &&
      !(ts.isBindingElement(parent) && parent.propertyName === node) &&
      !(ts.isPropertyAccessExpression(parent) && parent.name === node)
    ) {
      let target = null;
      if (outputVars.has(node.text)) {
        target = node;
      } else if (stateVars.has(node.text)) {
        if (
          ts.isPropertyAccessExpression(parent) &&
          parent.name.text === "outputs"
        ) {
          target = parent;
        } else if (!ts.isPropertyAccessExpression(parent)) {
          unclear.push(
            `line ${line(source, node)}: the whole nested.state result is used`,
          );
        }
      }
      if (target) {
        const name = readOf(target);
        if (name !== null) reads.add(name);
        else {
          unclear.push(
            `line ${line(source, target)}: ${target.parent.getText(source).slice(0, 60)}`,
          );
        }
      }
    }
    ts.forEachChild(node, uses);
  }
  uses(source);

  return {
    runs,
    reads: [...reads],
    unclear,
    visible: /\bconst\s+visible\s*=|\bfunction\s+visible\s*\(/.test(script),
  };
}

// the pipeline outputs fed by a Flow, which an awaited output must be
function fedOutputs(pipeline) {
  return Object.entries(pipeline.outputs ?? {})
    .filter(([, output]) => Object.keys(output.flows ?? {}).length > 0)
    .map(([key]) => key);
}

// the child slugs a call site's first argument can name: a literal, or a node
// input fed by a pipeline input, with their defaults
function slugsOf(slug, doc, nodeKey) {
  const literal = /^["'`]([^"'`$]+)["'`]$/.exec(slug);
  if (literal) return { slugs: [literal[1]], from: "literal" };
  const name = /(?:inputs\.)?(\w+)$/.exec(slug)?.[1];
  const node = doc.nodes[nodeKey];
  const input = node?.inputs?.[name];
  if (!input) return { slugs: [], from: `expression ${slug}` };
  const slugs = new Set(input.default ? [input.default] : []);
  const feeders = [];
  for (const [key, pipelineInput] of Object.entries(doc.inputs ?? {})) {
    for (const flow of Object.values(pipelineInput.flows ?? {})) {
      if (flow.to === nodeKey && flow.input === name) {
        feeders.push(`pipeline input ${key}`);
        if (pipelineInput.default) slugs.add(pipelineInput.default);
      }
    }
  }
  for (const flow of Object.values(doc.flows ?? {})) {
    if (flow.to === nodeKey && flow.input === name) {
      feeders.push(`node ${flow.from}.${flow.output}`);
    }
  }
  return {
    slugs: [...slugs],
    from: `input ${name}${feeders.length ? ` (from ${feeders.join(", ")})` : ""}`,
  };
}

function scan(args) {
  const children = new Map();
  const stated = new Map();
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--child") {
      const [slug, file] = args[++i].split("=");
      children.set(slug, parse(fs.readFileSync(file, "utf8")));
    } else if (args[i] === "--slug") {
      const [node, slug] = args[++i].split("=");
      stated.set(node, [...(stated.get(node) ?? []), slug]);
    } else {
      files.push(args[i]);
    }
  }

  for (const file of files) {
    const doc = parse(fs.readFileSync(file, "utf8"));
    for (const [key, node] of Object.entries(doc.nodes ?? {})) {
      const script = node.script ?? "";
      if (!needsMigration(script)) continue;
      const kind = hasPrelude(script)
        ? refreshPrelude(script) === script
          ? "v1 prelude (current)"
          : "v1 prelude (older)"
        : CORE_1.test(script)
          ? "core@1"
          : /["']registry:core@2\/node\.js["']/.test(script)
            ? "core@2"
            : "other";
      // lines as in the extracted script, behind the current prelude
      const { runs, reads, unclear, visible } = analyse(refreshPrelude(script));
      console.log(
        `${path.basename(file)} | ${key} | ${kind}${visible ? " | visible()" : ""}`,
      );
      console.log(`  child outputs read: ${reads.join(", ") || "none"}`);
      for (const problem of unclear) console.log(`  unclear read ${problem}`);
      for (const run of runs) {
        const found = slugsOf(run.slug, doc, key);
        const slugs = [
          ...new Set([...found.slugs, ...(stated.get(key) ?? [])]),
        ];
        const from = stated.has(key) ? `${found.from}, stated` : found.from;
        console.log(
          `  nested.run line ${run.line}: slug ${from}: ${slugs.join(", ") || "unknown"}${run.outputs ? ` | already ${run.outputs}` : ""}`,
        );
        let proposal = reads;
        const why = [];
        if (runs.length > 1)
          why.push("several call sites: map the reads to each by hand");
        if (unclear.length > 0) why.push("unclear reads");
        if (reads.length === 0) why.push("no clear reads");
        if (slugs.length === 0) why.push("child Deploy unknown");
        for (const slug of slugs) {
          const child = children.get(slug);
          if (!child) {
            why.push(`no pipeline for ${slug} (pass --child ${slug}=<yaml>)`);
            continue;
          }
          const fed = fedOutputs(child);
          const missing = reads.filter((read) => !fed.includes(read));
          if (missing.length)
            why.push(`${slug} feeds no ${missing.join(", ")}`);
        }
        if (why.length) proposal = null;
        console.log(
          proposal
            ? `    propose outputs: ${JSON.stringify(proposal)}`
            : `    no outputs: ${why.join("; ")}`,
        );
      }
    }
  }
}

function extract([workDir, ...files]) {
  for (const file of files) {
    const doc = parse(fs.readFileSync(file, "utf8"));
    for (const [key, node] of Object.entries(doc.nodes ?? {})) {
      if (!needsMigration(node.script ?? "")) continue;
      const target = path.join(workDir, folder(file), `${key}.js`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, refreshPrelude(node.script));
      console.log(target);
    }
  }
}

function apply([workDir, outDir, ...files]) {
  for (const file of files) {
    const doc = parseDocument(fs.readFileSync(file, "utf8"));
    const nodes = doc.get("nodes");
    for (const pair of nodes?.items ?? []) {
      const key = pair.key.value ?? pair.key;
      const script = pair.value.get("script");
      if (typeof script !== "string") continue;
      const edited = path.join(workDir, folder(file), `${key}.js`);
      const next = fs.existsSync(edited)
        ? fs.readFileSync(edited, "utf8")
        : refreshPrelude(script);
      if (next !== script) pair.value.set("script", next);
    }
    const target = path.join(outDir, path.basename(file));
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(target, doc.toString({ lineWidth: 0 }));
    console.log(target);
  }
}

const [command, ...args] = process.argv.slice(2);
const commands = { scan, extract, apply };
if (!commands[command]) {
  console.error("Usage: core-v2.mjs scan|extract|apply …");
  process.exit(1);
}
commands[command](args);
