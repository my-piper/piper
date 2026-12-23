import { toEnglish } from "utils/i18n";
import { describe, expect, it } from "vitest";

describe("toEnglish", () => {
  it.each([
    { source: "Plain text ", expected: null },
    { source: "x = 1; y = 2", expected: null },
    { source: "en=A;ru=Б", expected: { text: "A", english: true } },
    { source: "en=a;b;ru=в", expected: { text: "a;b", english: true } },
    { source: "ru=Б;de=C", expected: { text: "Б", english: false } },
    { source: "en=;ru=Б", expected: { text: "Б", english: false } },
    { source: "en=;ru=", expected: { text: "", english: true } },
    { source: "A\n--- ru ---\nБ", expected: { text: "A", english: true } },
    {
      source: "en=1: Fast;ru=1: Быстро\nen=2: Best;ru=2: Лучше",
      expected: { text: "1: Fast\n2: Best", english: true },
    },
    {
      source: "en=one\ntwo;ru=раз\nдва",
      expected: { text: "one\ntwo", english: true },
    },
  ])("reads $source", ({ source, expected }) => {
    const english = toEnglish(source);

    expect(english).toEqual(expected);
  });
});
