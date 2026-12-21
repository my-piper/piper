import { getLabel } from "utils/i18n";
import { describe, expect, it } from "vitest";
import cases from "./localized-text-cases.json";

// The frontend runs the same table (frontend/tests/unit/utils/i18n.spec.ts).
describe("Localized Text", () => {
  it.each(cases)("reads $name", ({ source, expected }) => {
    const result = getLabel(source);

    expect(result).toBe(expected);
  });

  it("reads the same text on every call", () => {
    const source = "Hello\n--- ru ---\nПривет\n";

    const results = [getLabel(source), getLabel(source), getLabel(source)];

    expect(results).toEqual(["Hello", "Hello", "Hello"]);
  });
});
