# Awaited outputs

A Child Launch request may name `outputs`, the child pipeline outputs its
caller awaits (#565). The child then finishes once those have values: its run
is `done`, it leaves its scope and its remaining nodes are stopped. Without
`outputs` it finishes once every pipeline output fed by a Flow has a value, and
a child that skips branches never does. In a script, `core@2`'s
`nested.run(slug, { inputs, outputs })` and the current v1 prelude's
`nested.run(endpoint, { inputs, outputs })` pass it on.

## The rule

Give a `nested.run` call site `outputs` only when both hold:

1. **Clear reads.** The script reads the child's outputs only as
   `outputs.get("<literal>")` or `outputs.has("<literal>")` on the `outputs`
   of a `nested.state(key)` result, and you can tell which call site's child
   each read belongs to. `outputs` is exactly those names: every name the
   script reads, including one read only after another (`siglip2_details`
   next to `siglip2_labels`), since a child finished early never sets the
   rest.
2. **Fed by the child.** You have the pipeline of every Deploy the call site
   can start, and every name is one of its pipeline outputs with at least one
   Flow. The backend refuses anything else before any sibling starts, and the
   node fails.

Otherwise leave `outputs` out and list the call site in the report with the
reason. **Unclear reads** are: a computed name (`outputs.get(name)`), the
whole map used (`Object.fromEntries(outputs)`, a loop, a spread, passing
`outputs` on), the whole `nested.state` result passed on, or several call
sites whose reads you can't assign. **Unknown children** are: a slug the
script computes, or an input with no default whose Deploy nobody stated.
Leave those out too. When the child's pipeline isn't available, say so and
don't guess its outputs.

A slug taken from an input can name different Deploys at run time (Violations'
`endpoint` accepts detector v3 and v5). Check the names against every Deploy
the input is meant to name, and report that they must keep feeding them.

## The helper

`core-v2.mjs scan` lists each call site with the child slug it found and the
names it reads, flags unclear reads, and proposes `outputs` when the rule
holds for the pipelines passed with `--child <slug>=<yaml>` (and slugs stated
with `--slug <node>=<slug>`). Its proposal is a starting point: read the call
site and decide.

## When outputs replaces a workaround

`visible()` (a wrapper marking every child `finished` so that `nested.state`
answers partial outputs) is what scripts did before `outputs`. Remove it, and
pass `payload.children` to `createNested` as it is, once every call site of the
script has `outputs`. Where a call site keeps no `outputs`, keep `visible()`
and report it: without it, `nested.state` answers nothing until the child sets
every fed output.

```js
const visible = (children) =>
  Object.fromEntries(
    Object.entries(children ?? {}).map(([key, child]) => [
      key,
      { ...child, status: "finished" },
    ])
  );
const { nested, launches } = createNested(visible(payload.children));
```
