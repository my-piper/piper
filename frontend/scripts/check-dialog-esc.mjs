#!/usr/bin/env node
// Fails when a dialog turns off Taiga's `dismissible`, which stops Esc from
// closing it. Every dialog closes on Esc (docs/design.md#dialogs, #479); a
// form that must ignore a click outside sets `closeOnClickOutside` on
// <app-routed-dialog> instead. Only the files listed below may opt out.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** File (relative to frontend/) → why its dialog ignores Esc. */
const ALLOWED = {
  // the confirm-email message blocks sign-up until the email is confirmed
  "src/app/signup/signup.component.html": "blocking by design",
  // the routed dialog computes dismissible itself: Esc closes, outside clicks are opt-in
  "src/app/routed-dialog/routed-dialog.component.ts": "decides per trigger",
};

const OPT_OUT = /dismissible\]?\s*[:=]\s*["']?\s*false/;

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* files(path);
    } else if (/\.(ts|html)$/.test(entry.name)) {
      yield path;
    }
  }
}

const found = [];
for (const path of files(join(ROOT, "src"))) {
  const file = relative(ROOT, path);
  if (file in ALLOWED) {
    continue;
  }
  readFileSync(path, "utf8")
    .split("\n")
    .forEach((line, i) => {
      if (OPT_OUT.test(line)) {
        found.push(`  ${file}:${i + 1}: ${line.trim()}`);
      }
    });
}

if (found.length > 0) {
  process.stderr.write(
    [
      "These dialogs turn off dismissible, so Esc no longer closes them:",
      ...found,
      "Every dialog closes on Esc (docs/design.md#dialogs). Use",
      '[closeOnClickOutside]="false" on <app-routed-dialog> for a form, or list',
      "the file in scripts/check-dialog-esc.mjs with the reason.",
      "",
    ].join("\n"),
  );
  process.exit(1);
}
