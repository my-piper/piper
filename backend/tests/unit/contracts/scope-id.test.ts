import ajv from "app/ajv";
import { toInstance, validate } from "utils/transform";
import { RunScope } from "models/run-scope";
import { ProjectScope } from "models/project-scope";
import PROJECT from "schemas/project.json" with { type: "json" };
import { describe, expect, it } from "vitest";

// the Project holds its Scope (ADR 0034): project.json has the pattern
const SCOPE_ID = PROJECT.properties.scope.properties.id;
const validateSchema = ajv.compile(SCOPE_ID);

async function accepts(model: object) {
  try {
    await validate(model);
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
  ])(
    "%s is %s for RunScope, ProjectScope and the project schema",
    async (id, ok) => {
      const byRunScope = await accepts(
        toInstance({ id, activated: true, maxConcurrent: 1 }, RunScope)
      );
      const byProjectScope = await accepts(
        toInstance({ id, maxConcurrent: 1 }, ProjectScope)
      );

      const bySchema = validateSchema(id);

      expect(byRunScope).toBe(ok);
      expect(byProjectScope).toBe(ok);
      expect(bySchema).toBe(ok);
    }
  );
});
