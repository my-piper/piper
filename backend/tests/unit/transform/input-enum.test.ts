import { NodeInput } from "models/node";
import { PipelineInput } from "models/pipeline";
import { Primitive } from "types/primitive";
import { toInstance, toPlain } from "utils/transform";
import { describe, expect, it } from "vitest";

type WithEnum = new () => { enum: Primitive[] };

describe.each<{ name: string; cls: WithEnum }>([
  { name: "NodeInput", cls: NodeInput },
  { name: "PipelineInput", cls: PipelineInput },
])("$name enum", ({ cls }) => {
  it("keeps the primitive values when read", () => {
    const plain = { type: "string", enum: [1, "a", true] };

    const input = toInstance(plain, cls);

    expect(input.enum).toEqual([1, "a", true]);
  });

  it("gives the same values back when written", () => {
    const input = toInstance({ type: "string", enum: [1, "a", true] }, cls);

    const plain = toPlain(input) as { enum: unknown[] };

    expect(plain.enum).toEqual([1, "a", true]);
  });
});
