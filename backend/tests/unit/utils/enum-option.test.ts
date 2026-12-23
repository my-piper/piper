import { optionValue } from "utils/enum-option";
import { describe, expect, it } from "vitest";

describe("optionValue", () => {
  it.each([
    { option: "raw", expected: "raw" },
    { option: "png|PNG", expected: "png" },
    { option: "|None", expected: "" },
    { option: "1:1 <Square>", expected: "1:1" },
    { option: "4:3|Photo <Wide>", expected: "4:3" },
    { option: "hd <Fast> <Best>|HD", expected: "hd  " },
    { option: "a < b", expected: "a < b" },
    { option: "<a<b>c", expected: "c" },
  ])("reads $option as $expected", ({ option, expected }) => {
    const value = optionValue(option);

    expect(value).toBe(expected);
  });

  it("reads an option of many unclosed brackets in one pass", () => {
    const option = "<".repeat(1_000_000);

    const value = optionValue(option);

    expect(value).toBe(option);
  });
});
