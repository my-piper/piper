import {
  arrayTransformer,
  commaArrayTransformer,
  dateTransformer,
  jsonModelTransformer,
  jsonObjectTransformer,
  objectMapTransformer,
  objectTransformer,
  primitiveArrayTransformer,
  primitiveMapTransformer,
  primitiveTransformer,
} from "core-kit/packages/transform";
import { Expose, TransformationType } from "core-kit/packages/transform";
import { describe, expect, it } from "vitest";

const { PLAIN_TO_CLASS, CLASS_TO_PLAIN, CLASS_TO_CLASS } = TransformationType;

class Item {
  @Expose()
  name?: string;
}

describe("arrayTransformer", () => {
  it.each([
    { type: PLAIN_TO_CLASS, value: ["a", "b"], expected: ["a", "b"] },
    { type: PLAIN_TO_CLASS, value: "a", expected: ["a"] },
    { type: PLAIN_TO_CLASS, value: null, expected: [] },
    { type: PLAIN_TO_CLASS, value: undefined, expected: [] },
    { type: PLAIN_TO_CLASS, value: "", expected: [] },
    { type: PLAIN_TO_CLASS, value: 0, expected: [] },
    { type: CLASS_TO_PLAIN, value: ["a"], expected: ["a"] },
    { type: CLASS_TO_PLAIN, value: "a", expected: ["a"] },
    { type: CLASS_TO_PLAIN, value: undefined, expected: [] },
  ])(
    "converts $value with type $type to $expected",
    ({ type, value, expected }) => {
      const transform = arrayTransformer<any>();

      const result = transform({ value, type });

      expect(result).toEqual(expected);
    }
  );

  it("refuses a class to class conversion", () => {
    const transform = arrayTransformer<string>();

    const convert = () => transform({ value: ["a"], type: CLASS_TO_CLASS });

    expect(convert).toThrow("It is not supported");
  });
});

describe("commaArrayTransformer", () => {
  it.each([
    { type: PLAIN_TO_CLASS, value: "a,b,c", expected: ["a", "b", "c"] },
    { type: PLAIN_TO_CLASS, value: "a", expected: ["a"] },
    { type: PLAIN_TO_CLASS, value: ["a", "b"], expected: ["a", "b"] },
    { type: PLAIN_TO_CLASS, value: "", expected: [] },
    { type: PLAIN_TO_CLASS, value: undefined, expected: [] },
    { type: PLAIN_TO_CLASS, value: "a,,b", expected: ["a", "", "b"] },
    { type: CLASS_TO_PLAIN, value: ["a", "b", "c"], expected: "a,b,c" },
    { type: CLASS_TO_PLAIN, value: [], expected: "" },
    { type: CLASS_TO_CLASS, value: ["a", "b"], expected: "a,b" },
  ])(
    "converts $value with type $type to $expected",
    ({ type, value, expected }) => {
      const result = commaArrayTransformer({ value, type });

      expect(result).toEqual(expected);
    }
  );

  it("fails to write a missing list", () => {
    const write = () =>
      commaArrayTransformer({
        value: undefined as unknown as string[],
        type: CLASS_TO_PLAIN,
      });

    expect(write).toThrow(TypeError);
  });
});

describe("dateTransformer", () => {
  const AT = new Date(Date.UTC(2026, 10, 30, 13, 43, 34));

  it.each([
    { value: "2026-11-30 13:43:34", expected: AT },
    { value: AT, expected: AT },
    { value: "2026-11-30T13:43:34Z", expected: null },
    { value: "2026-11-30 13:43:34.500", expected: null },
    { value: "2026-13-45 00:00:00", expected: null },
    { value: "", expected: null },
    { value: null, expected: null },
  ])(
    "reads $value with the default format as $expected",
    ({ value, expected }) => {
      const transform = dateTransformer();

      const result = transform({ value, type: PLAIN_TO_CLASS });

      expect(result).toEqual(expected);
    }
  );

  it.each([
    { date: AT, expected: "2026-11-30 13:43:34" },
    {
      date: new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 999)),
      expected: "2026-01-02 03:04:05",
    },
    { date: null, expected: undefined },
    { date: undefined, expected: undefined },
  ])(
    "writes $date with the default format as $expected",
    ({ date, expected }) => {
      const transform = dateTransformer();

      const result = transform({ value: date, type: CLASS_TO_PLAIN });

      expect(result).toBe(expected);
    }
  );

  it("reads and writes a custom format", () => {
    const transform = dateTransformer("dd.MM.yyyy");

    const read = transform({ value: "30.11.2026", type: PLAIN_TO_CLASS });
    const written = transform({ value: AT, type: CLASS_TO_PLAIN });

    expect([read, written]).toEqual([new Date(2026, 10, 30), "30.11.2026"]);
  });

  it("reads unixtime in milliseconds", () => {
    const transform = dateTransformer("unixtime");

    const result = transform({ value: 1780148614000, type: PLAIN_TO_CLASS });

    expect(result).toEqual(new Date(1780148614000));
  });

  it("reads an empty unixtime as null", () => {
    const transform = dateTransformer("unixtime");

    const result = transform({ value: 0, type: PLAIN_TO_CLASS });

    expect(result).toBeNull();
  });

  it("writes unixtime in seconds", () => {
    const transform = dateTransformer("unixtime");

    // Suspicious: reading takes milliseconds, writing gives seconds
    const result = transform({
      value: new Date(1780148614000),
      type: CLASS_TO_PLAIN,
    });

    expect(result).toBe(1780148614);
  });

  it("refuses a class to class conversion", () => {
    const transform = dateTransformer();

    const convert = () => transform({ value: AT, type: CLASS_TO_CLASS });

    expect(convert).toThrow("It is not supported");
  });
});

describe("objectTransformer", () => {
  it.each([
    { value: '{"a":1}', expected: { a: 1 } },
    { value: { a: 1 }, expected: { a: 1 } },
    { value: "", expected: null },
    { value: null, expected: null },
    { value: undefined, expected: null },
    { value: "[1,2]", expected: [1, 2] },
  ])("reads $value as $expected", ({ value, expected }) => {
    const result = objectTransformer({ value, type: PLAIN_TO_CLASS });

    expect(result).toEqual(expected);
  });

  it("fails to read invalid JSON text", () => {
    const read = () =>
      objectTransformer({ value: "{oops", type: PLAIN_TO_CLASS });

    expect(read).toThrow(SyntaxError);
  });

  it("writes the object unchanged", () => {
    const value = { a: 1 };

    const result = objectTransformer({ value, type: CLASS_TO_PLAIN });

    expect(result).toBe(value);
  });

  it("refuses a class to class conversion", () => {
    const convert = () =>
      objectTransformer({ value: {}, type: CLASS_TO_CLASS });

    expect(convert).toThrow("It is not supported");
  });
});

describe("objectMapTransformer", () => {
  it("reads a plain object as a map", () => {
    const transform = objectMapTransformer<number>();

    const result = transform({ value: { a: 1, b: 2 }, type: PLAIN_TO_CLASS });

    expect(result).toEqual(
      new Map([
        ["a", 1],
        ["b", 2],
      ])
    );
  });

  it("writes a map as a plain object", () => {
    const transform = objectMapTransformer<number>();

    const result = transform({
      value: new Map([
        ["a", 1],
        ["b", 2],
      ]),
      type: CLASS_TO_PLAIN,
    });

    expect(result).toEqual({ a: 1, b: 2 });
  });

  it.each([
    { type: PLAIN_TO_CLASS, value: undefined, expected: undefined },
    { type: PLAIN_TO_CLASS, value: null, expected: null },
    { type: CLASS_TO_PLAIN, value: undefined, expected: undefined },
    { type: CLASS_TO_PLAIN, value: null, expected: null },
  ])("keeps $value for type $type", ({ type, value, expected }) => {
    const transform = objectMapTransformer<number>();

    const result = transform({ value: value as any, type });

    expect(result).toBe(expected);
  });

  it("refuses a class to class conversion", () => {
    const transform = objectMapTransformer<number>();

    const convert = () => transform({ value: {}, type: CLASS_TO_CLASS });

    expect(convert).toThrow("It is not supported");
  });
});

describe("jsonModelTransformer", () => {
  it.each([
    { value: '{"name":"x","extra":1}' },
    { value: { name: "x", extra: 1 } },
  ])("reads $value as a model", ({ value }) => {
    const transform = jsonModelTransformer(Item);

    const result = transform({ value, type: PLAIN_TO_CLASS });

    expect(result).toBeInstanceOf(Item);
    expect(result).toEqual({ name: "x" });
  });

  it("writes a model as JSON text with exposed fields only", () => {
    const item = Object.assign(new Item(), { name: "x", extra: 1 });
    const transform = jsonModelTransformer(Item);

    const result = transform({ value: item, type: CLASS_TO_PLAIN });

    expect(result).toBe('{"name":"x"}');
  });

  it.each([
    { type: PLAIN_TO_CLASS, value: undefined, expected: undefined },
    { type: PLAIN_TO_CLASS, value: null, expected: null },
    { type: CLASS_TO_PLAIN, value: undefined, expected: undefined },
    { type: CLASS_TO_PLAIN, value: null, expected: null },
  ])("keeps $value for type $type", ({ type, value, expected }) => {
    const transform = jsonModelTransformer(Item);

    const result = transform({ value: value as any, type });

    expect(result).toBe(expected);
  });

  it("refuses a class to class conversion", () => {
    const transform = jsonModelTransformer(Item);

    const convert = () => transform({ value: {}, type: CLASS_TO_CLASS });

    expect(convert).toThrow("It is not supported");
  });
});

describe("jsonObjectTransformer", () => {
  it.each([
    { value: '{"a":[1]}', expected: { a: [1] } },
    { value: { a: [1] }, expected: { a: [1] } },
  ])("reads $value as $expected", ({ value, expected }) => {
    const result = jsonObjectTransformer({ value, type: PLAIN_TO_CLASS });

    expect(result).toEqual(expected);
  });

  it("writes an object as JSON text", () => {
    const result = jsonObjectTransformer({
      value: { a: [1] },
      type: CLASS_TO_PLAIN,
    });

    expect(result).toBe('{"a":[1]}');
  });

  it("fails to read an empty string", () => {
    const read = () =>
      jsonObjectTransformer({ value: "", type: PLAIN_TO_CLASS });

    expect(read).toThrow(SyntaxError);
  });

  it("writes a missing value as undefined", () => {
    const result = jsonObjectTransformer({
      value: undefined as unknown as object,
      type: CLASS_TO_PLAIN,
    });

    expect(result).toBeUndefined();
  });

  it("refuses a class to class conversion", () => {
    const convert = () =>
      jsonObjectTransformer({ value: {}, type: CLASS_TO_CLASS });

    expect(convert).toThrow("It is not supported");
  });
});

describe("primitiveMapTransformer", () => {
  it("reads a plain object as a map", () => {
    const result = primitiveMapTransformer({
      value: { a: 1, b: "x", c: true, d: null },
      type: PLAIN_TO_CLASS,
    });

    expect(result).toEqual(
      new Map<string, unknown>([
        ["a", 1],
        ["b", "x"],
        ["c", true],
        ["d", null],
      ])
    );
  });

  it("writes a map as a plain object", () => {
    const result = primitiveMapTransformer({
      value: new Map<string, any>([
        ["a", 1],
        ["b", "x"],
      ]),
      type: CLASS_TO_PLAIN,
    });

    expect(result).toEqual({ a: 1, b: "x" });
  });

  it.each([
    { type: PLAIN_TO_CLASS, value: undefined, expected: undefined },
    { type: PLAIN_TO_CLASS, value: null, expected: null },
    { type: CLASS_TO_PLAIN, value: undefined, expected: undefined },
    { type: CLASS_TO_PLAIN, value: null, expected: null },
  ])("keeps $value for type $type", ({ type, value, expected }) => {
    const result = primitiveMapTransformer({ value: value as any, type });

    expect(result).toBe(expected);
  });

  it("refuses a class to class conversion", () => {
    const convert = () =>
      primitiveMapTransformer({ value: {}, type: CLASS_TO_CLASS });

    expect(convert).toThrow("It is not supported");
  });
});

describe("primitiveTransformer and primitiveArrayTransformer", () => {
  it.each([
    { type: PLAIN_TO_CLASS, value: 5 },
    { type: CLASS_TO_PLAIN, value: 5 },
    { type: PLAIN_TO_CLASS, value: "x" },
    { type: CLASS_TO_PLAIN, value: false },
    { type: CLASS_TO_PLAIN, value: null },
    { type: PLAIN_TO_CLASS, value: undefined },
  ])("returns $value unchanged for type $type", ({ type, value }) => {
    const result = primitiveTransformer({ value: value as any, type });

    expect(result).toBe(value);
  });

  it.each([PLAIN_TO_CLASS, CLASS_TO_PLAIN])(
    "returns an array unchanged for type %s",
    (type) => {
      const value = [{ a: 1 }];

      const result = primitiveArrayTransformer({ value, type });

      expect(result).toBe(value);
    }
  );

  it("refuses a class to class conversion", () => {
    const convertPrimitive = () =>
      primitiveTransformer({ value: 1, type: CLASS_TO_CLASS });
    const convertArray = () =>
      primitiveArrayTransformer({ value: [], type: CLASS_TO_CLASS });

    expect(convertPrimitive).toThrow("It is not supported");
    expect(convertArray).toThrow("It is not supported");
  });
});
