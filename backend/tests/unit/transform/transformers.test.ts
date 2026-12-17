import {
  arrayTransformer,
  clickhouseDateTransformer,
  commaArrayTransformer,
  dateTransformer,
  formatClickhouseDate,
  jsonModelTransformer,
  jsonObjectTransformer,
  multipleMapTransformer,
  objectMapTransformer,
  objectsMapTransformer,
  objectTransformer,
  parseClickhouseDate,
  primitiveArrayTransformer,
  primitiveMapTransformer,
  primitiveTransformer,
} from "utils/transform";
import { Expose, TransformationType } from "utils/transform";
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
    { type: PLAIN_TO_CLASS, value: { a: 1 } },
    { type: PLAIN_TO_CLASS, value: [1, 2] },
    { type: PLAIN_TO_CLASS, value: '{"a":1}' },
    { type: PLAIN_TO_CLASS, value: "" },
    { type: PLAIN_TO_CLASS, value: 0 },
    { type: PLAIN_TO_CLASS, value: false },
    { type: PLAIN_TO_CLASS, value: null },
    { type: PLAIN_TO_CLASS, value: undefined },
    { type: CLASS_TO_PLAIN, value: { a: 1 } },
    { type: CLASS_TO_PLAIN, value: "42" },
    { type: CLASS_TO_PLAIN, value: 0 },
    { type: CLASS_TO_PLAIN, value: undefined },
  ])("keeps $value unchanged for type $type", ({ type, value }) => {
    const result = objectTransformer({ value, type });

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
      const value = [1, "a", true];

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

describe("objectsMapTransformer", () => {
  it("reads each value of a plain object as the model", () => {
    const transform = objectsMapTransformer(Item);

    const result = transform({
      value: { a: { name: "first", extra: 1 } },
      type: PLAIN_TO_CLASS,
    }) as Map<string, Item>;

    expect(result.get("a")).toBeInstanceOf(Item);
    expect(result.get("a")).toEqual({ name: "first" });
  });

  it("keeps a map that is already read", () => {
    const transform = objectsMapTransformer(Item);
    const value = new Map([["a", new Item()]]);

    const result = transform({ value, type: PLAIN_TO_CLASS });

    expect(result).toBe(value);
  });

  it("writes each model of a map as a plain object", () => {
    const transform = objectsMapTransformer(Item);
    const item = new Item();
    item.name = "first";

    const result = transform({
      value: new Map([["a", item]]),
      type: CLASS_TO_PLAIN,
    });

    expect(result).toEqual({ a: { name: "first" } });
  });

  it.each([
    { type: PLAIN_TO_CLASS, value: undefined },
    { type: PLAIN_TO_CLASS, value: null },
    { type: CLASS_TO_PLAIN, value: undefined },
    { type: CLASS_TO_PLAIN, value: null },
  ])("keeps $value for type $type", ({ type, value }) => {
    const transform = objectsMapTransformer(Item);

    const result = transform({ value: value as any, type });

    expect(result).toBe(value);
  });

  it("refuses a class to class conversion", () => {
    const transform = objectsMapTransformer(Item);

    const convert = () => transform({ value: {}, type: CLASS_TO_CLASS });

    expect(convert).toThrow("It is not supported");
  });
});

describe("multipleMapTransformer", () => {
  class TextValue {
    @Expose()
    text?: string;
  }

  class NumberValue {
    @Expose()
    number?: number;
  }

  const types = { text: TextValue, number: NumberValue };

  it("reads each value as the model its discriminator names", () => {
    const transform = multipleMapTransformer<object>("type", types);

    const result = transform({
      value: {
        a: { type: "text", text: "hello" },
        b: { type: "number", number: 1 },
      },
      type: PLAIN_TO_CLASS,
    }) as Map<string, object>;

    expect(result.get("a")).toBeInstanceOf(TextValue);
    expect(result.get("a")).toEqual({ text: "hello" });
    expect(result.get("b")).toBeInstanceOf(NumberValue);
    expect(result.get("b")).toEqual({ number: 1 });
  });

  it("writes each model with the discriminator of its class", () => {
    const transform = multipleMapTransformer<object>("type", types);
    const text = new TextValue();
    text.text = "hello";

    const result = transform({
      value: new Map([["a", text]]),
      type: CLASS_TO_PLAIN,
    });

    expect(result).toEqual({ a: { type: "text", text: "hello" } });
  });

  it.each([
    { type: PLAIN_TO_CLASS, value: undefined },
    { type: PLAIN_TO_CLASS, value: null },
    { type: CLASS_TO_PLAIN, value: undefined },
    { type: CLASS_TO_PLAIN, value: null },
  ])("keeps $value for type $type", ({ type, value }) => {
    const transform = multipleMapTransformer<object>("type", types);

    const result = transform({ value: value as any, type });

    expect(result).toBe(value);
  });
});

describe("parseClickhouseDate", () => {
  it.each([
    { source: "2026-12-17 10:20:30", expected: "2026-12-17T10:20:30.000Z" },
    { source: "2026-12-17 10:20:30.123", expected: "2026-12-17T10:20:30.123Z" },
    { source: "2026-12-17T10:20:30Z", expected: "2026-12-17T10:20:30.000Z" },
  ])("reads $source as UTC", ({ source, expected }) => {
    const result = parseClickhouseDate(source);

    expect(result?.toISOString()).toBe(expected);
  });

  it("reads text that is not a date as null", () => {
    const result = parseClickhouseDate("not a date");

    expect(result).toBeNull();
  });
});

describe("formatClickhouseDate", () => {
  const date = new Date("2026-12-17T10:20:30.123Z");

  it("writes a DateTime64 with milliseconds by default", () => {
    const result = formatClickhouseDate(date);

    expect(result).toBe("2026-12-17 10:20:30.123");
  });

  it("writes a DateTime without the fractional part", () => {
    const result = formatClickhouseDate(date, "DateTime");

    expect(result).toBe("2026-12-17 10:20:30");
  });
});

describe("clickhouseDateTransformer", () => {
  it("reads ClickHouse text as a date", () => {
    const transform = clickhouseDateTransformer();

    const result = transform({
      value: "2026-12-17 10:20:30.123",
      type: PLAIN_TO_CLASS,
    });

    expect(result).toEqual(new Date("2026-12-17T10:20:30.123Z"));
  });

  it("keeps a date that is already read", () => {
    const transform = clickhouseDateTransformer();
    const value = new Date();

    const result = transform({ value, type: PLAIN_TO_CLASS });

    expect(result).toBe(value);
  });

  it.each([{ value: "" }, { value: null }, { value: undefined }])(
    "reads $value as null",
    ({ value }) => {
      const transform = clickhouseDateTransformer();

      const result = transform({ value, type: PLAIN_TO_CLASS });

      expect(result).toBeNull();
    }
  );

  it("writes a date in the format of its column", () => {
    const transform = clickhouseDateTransformer("DateTime");

    const result = transform({
      value: new Date("2026-12-17T10:20:30.123Z"),
      type: CLASS_TO_PLAIN,
    });

    expect(result).toBe("2026-12-17 10:20:30");
  });

  it("leaves out a value that is not a date", () => {
    const transform = clickhouseDateTransformer();

    const result = transform({ value: null, type: CLASS_TO_PLAIN });

    expect(result).toBeUndefined();
  });

  it("refuses a class to class conversion", () => {
    const transform = clickhouseDateTransformer();

    const convert = () => transform({ value: null, type: CLASS_TO_CLASS });

    expect(convert).toThrow("It is not supported");
  });
});
