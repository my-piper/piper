import ajv from "app/ajv";
import { toInstance, validate } from "utils/transform";
import { RunScope } from "models/run-scope";
import PIPELINE from "schemas/pipeline.json" with { type: "json" };
import { describe, expect, it } from "vitest";

const SCOPE_ID = PIPELINE.definitions.Deploy.properties.scope.properties.id;
const validateSchema = ajv.compile(SCOPE_ID);

async function modelAccepts(id: string) {
  const scope = toInstance({ id, activated: true, maxConcurrent: 1 }, RunScope);
  try {
    await validate(scope);
    return true;
  } catch {
    return false;
  }
}

describe("a scope id", () => {
  it.each([
    ["scope_1", true],
    ["abcde", true],
    ["a".repeat(40), true],
    ["abcd", false],
    ["a".repeat(41), false],
    ["abc-de", false],
    ["abc:de", false],
    ["abc\\de", false],
    ["abc]de", false],
    ["abc^de", false],
    ["Abcde", false],
  ])("%s is %s for both RunScope and the pipeline schema", async (id, ok) => {
    const byModel = await modelAccepts(id);

    const bySchema = validateSchema(id);

    expect(byModel).toBe(ok);
    expect(bySchema).toBe(ok);
  });
});
