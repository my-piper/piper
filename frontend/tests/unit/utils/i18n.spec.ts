import { getLabel } from "src/utils/i18n";
import cases from "../../../../backend/tests/unit/utils/localized-text-cases.json";

// The backend runs the same table (backend/tests/unit/utils/localized-text.test.ts).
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
