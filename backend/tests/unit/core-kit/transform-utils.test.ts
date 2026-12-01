import {
  Expose,
  IsNotEmpty,
  mapTo,
  MinLength,
  nestedKeys,
  Transform,
  toInstance,
  toModel,
  toModels,
  toPlain,
  Type,
  validate,
  ValidateNested,
  dateTransformer,
} from "core-kit/packages/transform";
import { DataError, NotFoundError } from "core-kit/types/errors";
import { describe, expect, it } from "vitest";

class Child {
  @Expose()
  title?: string;
}

class Parent {
  @Expose()
  name?: string;

  @Expose()
  count?: number;

  @Expose()
  @Type(() => Child)
  child?: Child;

  secret?: string;
}

class Dated {
  @Expose()
  name?: string;

  @Expose()
  @Transform(dateTransformer())
  at?: Date;
}

class Other {
  @Expose()
  name?: string;

  @Expose()
  extra?: string;
}

class Checked {
  @Expose()
  @IsNotEmpty()
  name?: string;

  @Expose()
  @MinLength(3)
  code?: string;

  @Expose()
  @ValidateNested()
  @Type(() => Checked)
  nested?: Checked;
}

describe("toInstance", () => {
  it("builds a model with exposed fields and nested models", () => {
    const plain = {
      name: "p",
      count: 2,
      child: { title: "c", extra: 1 },
      secret: "s",
      unknown: 1,
    };

    const model = toInstance(plain, Parent);

    expect(model).toBeInstanceOf(Parent);
    expect(model.child).toBeInstanceOf(Child);
    expect(model).toEqual({
      name: "p",
      count: 2,
      child: { title: "c" },
    });
  });

  it("omits unset fields and keeps falsy values", () => {
    const model = toInstance({ name: "", count: 0 }, Parent);

    expect(Object.keys(model).sort()).toEqual(["count", "name"]);
    expect(model).toEqual({ name: "", count: 0 });
  });

  it("keeps explicit null", () => {
    const model = toInstance({ name: null }, Parent);

    expect(model.name).toBeNull();
  });
});

describe("toPlain", () => {
  it("writes exposed fields and drops the rest", () => {
    const model = Object.assign(new Parent(), {
      name: "p",
      secret: "s",
      child: Object.assign(new Child(), { title: "c" }),
    });

    const plain = toPlain(model);

    expect(plain).toEqual({ name: "p", child: { title: "c" } });
  });

  it("writes dates in the job format", () => {
    const model = Object.assign(new Dated(), {
      at: new Date(Date.UTC(2026, 10, 30, 13, 43, 34, 500)),
    });

    const plain = toPlain(model);

    expect(plain).toEqual({ at: "2026-11-30 13:43:34" });
  });

  it("reads dates in the job format", () => {
    const model = toInstance({ at: "2026-11-30 13:43:34" }, Dated);

    expect(model.at).toEqual(new Date(Date.UTC(2026, 10, 30, 13, 43, 34)));
  });

  it("reads a missing date as null", () => {
    // Suspicious: an unset date field becomes null, not unset
    const model = toInstance({ name: "n" }, Dated);

    expect(model.at).toBeNull();
  });

  it("omits unset fields and keeps falsy values", () => {
    const model = Object.assign(new Parent(), { name: "", count: 0 });

    const plain = toPlain(model);

    expect(plain).toEqual({ name: "", count: 0 });
  });

  it.each([
    { value: undefined, expected: undefined },
    { value: null, expected: null },
  ])("returns $expected for $value", ({ value, expected }) => {
    const plain = toPlain(value);

    expect(plain).toBe(expected);
  });
});

describe("mapTo", () => {
  it("copies fields that the target model exposes", () => {
    const source = Object.assign(new Parent(), {
      name: "p",
      count: 2,
      secret: "s",
    });

    const other = mapTo(source, Other);

    expect(other).toBeInstanceOf(Other);
    expect(other).toEqual({ name: "p" });
  });

  it("reads a plain object", () => {
    const other = mapTo({ name: "p", extra: "e", unknown: 1 }, Other);

    expect(other).toEqual({ name: "p", extra: "e" });
  });

  it("does not run the field transformers", () => {
    const source = Object.assign(new Dated(), {
      at: new Date(Date.UTC(2026, 10, 30, 13, 43, 34)),
    });

    const mapped = mapTo(source, Dated);

    expect(mapped.at).toBeInstanceOf(Date);
    expect(mapped.at).toEqual(source.at);
  });

  it("skips circular references instead of failing", () => {
    const source: Record<string, unknown> = { name: "p" };
    source.self = source;

    const other = mapTo(source, Other);

    expect(other).toEqual({ name: "p" });
  });
});

describe("validate", () => {
  it("accepts a valid model", async () => {
    const model = Object.assign(new Checked(), { name: "n", code: "abc" });

    const result = await validate(model);

    expect(result).toBeUndefined();
  });

  it("joins all constraint messages into a data error", async () => {
    const model = Object.assign(new Checked(), { code: "ab" });

    const failure = await validate(model).catch((e) => e);

    expect(failure).toBeInstanceOf(DataError);
    expect(failure.message).toBe(
      "name should not be empty | code must be longer than or equal to 3 characters"
    );
    expect(failure.details).toBeUndefined();
  });

  it("includes messages of nested models", async () => {
    const model = Object.assign(new Checked(), {
      name: "n",
      code: "abc",
      nested: Object.assign(new Checked(), { name: "" }),
    });

    const failure = await validate(model).catch((e) => e);

    expect(failure.message).toBe(
      "name should not be empty | code must be longer than or equal to 3 characters"
    );
  });
});

describe("nestedKeys", () => {
  it.each([
    { obj: { a: 1 }, expected: { a: 1 } },
    {
      obj: { "a.b": 1, "a.c": 2, d: 3 },
      expected: { a: { b: 1, c: 2 }, d: 3 },
    },
    { obj: { "a.b.c": 1 }, expected: { a: { b: { c: 1 } } } },
    { obj: { a: null, b: 1 }, expected: { b: 1 } },
    { obj: { a: undefined }, expected: { a: undefined } },
    { obj: { a: 0, b: "" }, expected: { a: 0, b: "" } },
    { obj: {}, expected: null },
    { obj: { a: null }, expected: null },
  ])("turns $obj into $expected", ({ obj, expected }) => {
    const result = nestedKeys(obj);

    expect(result).toEqual(expected);
  });
});

describe("toModel and toModels", () => {
  it("converts a flat document with dotted keys into a model", () => {
    const model = toModel({ name: "p", "child.title": "c" }, Parent);

    expect(model).toBeInstanceOf(Parent);
    expect(model).toEqual({ name: "p", child: { title: "c" } });
  });

  it.each([null, undefined])("throws not found for %s", (obj) => {
    const convert = () => toModel(obj as unknown as object, Parent);

    expect(convert).toThrow(NotFoundError);
  });

  it("builds an empty model from an object without usable values", () => {
    const model = toModel({ a: null }, Parent);

    expect(model).toBeInstanceOf(Parent);
    expect(model).toEqual({});
  });

  it("converts every document and gives empty models for empty ones", () => {
    const models = toModels([{ name: "a" }, {}, { name: "b" }], Parent);

    expect(models.map((m) => m instanceof Parent)).toEqual([true, true, true]);
    expect(models).toEqual([{ name: "a" }, {}, { name: "b" }]);
  });
});
