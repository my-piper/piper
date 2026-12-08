import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATIONS = join(__dirname, "../../../../migrations");

// `migrate` refuses to open a folder where two migrations share a version
// ("duplicate migration file"), which two PRs merged in parallel can cause
function versions(folder: string): Map<string, Set<string>> {
  const byVersion = new Map<string, Set<string>>();
  for (const file of readdirSync(join(MIGRATIONS, folder))) {
    const match = /^(\d+)_(.+)\.(up|down)\.\w+$/.exec(file);
    if (!match) {
      continue;
    }
    const [, version, name] = match;
    byVersion.set(version, (byVersion.get(version) ?? new Set()).add(name));
  }
  return byVersion;
}

describe("migration versions", () => {
  it.each(["mongo", "clickhouse"])("%s uses each version once", (folder) => {
    const byVersion = versions(folder);

    const shared = [...byVersion]
      .filter(([, names]) => names.size > 1)
      .map(([version, names]) => `${version}: ${[...names].join(", ")}`);

    expect(byVersion.size).toBeGreaterThan(0);
    expect(shared).toEqual([]);
  });
});
