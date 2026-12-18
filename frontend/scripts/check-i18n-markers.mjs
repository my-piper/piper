#!/usr/bin/env node
// Fails on Angular i18n markers (`i18n`, `i18n-<attr>`) in templates. The app
// is English-only and has no @angular/localize (ADR 0028, #956): without it
// the attributes do nothing, so text is written as plain English. The `| i18n`
// pipe reads Localized Text and is not a marker. `$localize` is caught by
// ESLint.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

// An attribute: whitespace not after the pipe's `|`, then the name.
const MARKER = /(?<![|\s])\s+i18n(-[\w.-]+)?(?=[\s=/>]|$)/;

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

/** The template of a .html file, or the inline `template:` of a .ts file. */
function templates(path, text) {
  if (path.endsWith(".html")) {
    return [{ text, offset: 0 }];
  }
  return [...text.matchAll(/template:\s*`([^`]*)`/g)].map((m) => ({
    text: m[1],
    offset: m.index + m[0].indexOf("`") + 1,
  }));
}

const found = [];
for (const path of files(join(ROOT, "src"))) {
  const source = readFileSync(path, "utf8");
  for (const { text, offset } of templates(path, source)) {
    text.split("\n").forEach((line, i) => {
      if (MARKER.test(line)) {
        const at = source.slice(0, offset).split("\n").length + i;
        found.push(`  ${relative(ROOT, path)}:${at}: ${line.trim()}`);
      }
    });
  }
}

if (found.length > 0) {
  process.stderr.write(
    [
      "These templates carry i18n markers, which do nothing without @angular/localize:",
      ...found,
      "Remove the attribute and keep the English text (ADR 0028).",
      "",
    ].join("\n"),
  );
  process.exit(1);
}
