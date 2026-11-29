import { toInstance, toPlain } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import { Delta, diff } from "jsondiffpatch/with-text-diffs";
import { Environment } from "models/environment";
import { Pipeline } from "models/pipeline";
import { decrypt, encrypt } from "packages/environment/crypt-environment";
import {
  applyProjectDelta,
  pruneProjectEnvironment,
  showProjectEnvironment,
} from "packages/environment/project-environment";
import { describe, expect, it } from "vitest";
import { pipelineFixture } from "../../fixtures/pipeline";

const DECLARED = [
  "API_URL",
  "ARTWORKS_PASSWORD",
  "ARTWORKS_USER",
  "BASE_URL",
  "MULEROUTER_API_KEY",
  "OPENAI_KEY",
  "RETRIES",
];

function pipelineDeclaring(names: string[] = DECLARED) {
  const plain = pipelineFixture();
  Object.assign(plain.nodes.echo_node, {
    environment: Object.fromEntries(
      names.map((name) => [name, { type: "string" }])
    ),
  });
  return toInstance(plain, Pipeline);
}

/** A stored Project Environment: encrypted, as in MongoDB. */
function stored(plain: object) {
  const environment = toInstance(plain, Environment);
  encrypt(environment);
  return environment;
}

function decrypted(environment: Environment) {
  const copy = toInstance(toPlain(environment), Environment);
  decrypt(copy);
  return {
    variables: Object.fromEntries(copy.variables ?? []),
    visible: copy.visible,
    bindings: copy.bindings && Object.fromEntries(copy.bindings),
  };
}

/** The delta a client sends after editing the shown Environment. */
function edit(environment: Environment, edited: object) {
  return diff(toPlain(showProjectEnvironment(environment)), edited);
}

describe("showing a Project Environment", () => {
  it("shows Visible Variables and hides Secret Variables", () => {
    const environment = stored({
      variables: {
        OPENAI_KEY: "sk-project",
        BASE_URL: "https://a",
        RETRIES: 3,
      },
      visible: ["BASE_URL"],
    });

    const shown = showProjectEnvironment(environment);

    expect(Object.fromEntries(shown.variables)).toEqual({
      OPENAI_KEY: "[encrypted]",
      BASE_URL: "https://a",
      RETRIES: 3,
    });
    expect(decrypted(environment).variables.OPENAI_KEY).toBe("sk-project");
  });
});

describe("editing a Project Environment", () => {
  it("keeps a Secret Variable the delta doesn't touch", async () => {
    const environment = stored({
      variables: { OPENAI_KEY: "sk-project", RETRIES: 3 },
    });
    const delta = edit(environment, {
      variables: { OPENAI_KEY: "[encrypted]", RETRIES: 4 },
    });

    const result = await applyProjectDelta(
      environment,
      delta,
      pipelineDeclaring()
    );

    expect(decrypted(result)).toEqual({
      variables: { OPENAI_KEY: "sk-project", RETRIES: 4 },
      visible: undefined,
      bindings: undefined,
    });
  });

  it("stores every string value encrypted", async () => {
    const delta = diff(
      { variables: {} },
      { variables: { OPENAI_KEY: "sk-new", RETRIES: 3 } }
    );

    const result = await applyProjectDelta(
      undefined,
      delta,
      pipelineDeclaring()
    );

    expect(result.variables.get("OPENAI_KEY")).not.toBe("sk-new");
    expect(result.variables.get("RETRIES")).toBe(3);
    expect(decrypted(result).variables).toEqual({
      OPENAI_KEY: "sk-new",
      RETRIES: 3,
    });
  });

  it("leaves the stored Environment it was given unchanged", async () => {
    const environment = stored({ variables: { OPENAI_KEY: "sk-project" } });
    const before = toPlain(environment);
    const delta = edit(environment, { variables: { OPENAI_KEY: "sk-new" } });

    await applyProjectDelta(environment, delta, pipelineDeclaring());

    expect(toPlain(environment)).toEqual(before);
  });

  it("drops a Secret Variable revealed without a new value", async () => {
    const environment = stored({
      variables: { OPENAI_KEY: "sk-project", RETRIES: 3 },
    });
    const delta = edit(environment, {
      variables: { OPENAI_KEY: "[encrypted]", RETRIES: 3 },
      visible: ["OPENAI_KEY"],
    });

    const result = await applyProjectDelta(
      environment,
      delta,
      pipelineDeclaring()
    );

    expect(decrypted(result)).toEqual({
      variables: { RETRIES: 3 },
      visible: [],
      bindings: undefined,
    });
  });

  it("shows a Secret Variable revealed with a new value", async () => {
    const environment = stored({ variables: { OPENAI_KEY: "sk-project" } });
    const delta = edit(environment, {
      variables: { OPENAI_KEY: "sk-new" },
      visible: ["OPENAI_KEY"],
    });

    const result = await applyProjectDelta(
      environment,
      delta,
      pipelineDeclaring()
    );

    expect(decrypted(result)).toEqual({
      variables: { OPENAI_KEY: "sk-new" },
      visible: ["OPENAI_KEY"],
      bindings: undefined,
    });
  });

  it("doesn't reveal a secret edited in place by a text delta", async () => {
    const secret = `sk-project-${"a".repeat(70)}`;
    const environment = stored({ variables: { OPENAI_KEY: secret } });
    const delta: Delta = {
      variables: { OPENAI_KEY: ["@@ -0,0 +1,1 @@\n+x\n", 0, 2] },
      visible: [["OPENAI_KEY"]],
    };

    const result = await applyProjectDelta(
      environment,
      delta,
      pipelineDeclaring()
    );

    expect(decrypted(result).variables.OPENAI_KEY).not.toContain(secret);
  });

  it.each([{ placeholder: "[encrypted]" }, { placeholder: "[hidden]" }])(
    "restores the stored value for the placeholder $placeholder",
    async ({ placeholder }) => {
      const environment = stored({ variables: { OPENAI_KEY: "sk-project" } });
      const delta = diff(
        { variables: { OPENAI_KEY: "[encrypted]" } },
        { variables: { OPENAI_KEY: placeholder } }
      );

      const result = await applyProjectDelta(
        environment,
        delta,
        pipelineDeclaring()
      );

      expect(decrypted(result).variables).toEqual({ OPENAI_KEY: "sk-project" });
    }
  );

  it("drops a placeholder sent for a Variable with nothing stored", async () => {
    const environment = stored({ variables: {} });
    const delta = diff(
      { variables: {} },
      { variables: { MULEROUTER_API_KEY: "[hidden]" } }
    );

    const result = await applyProjectDelta(
      environment,
      delta,
      pipelineDeclaring()
    );

    expect(decrypted(result).variables).toEqual({});
  });

  it("drops the own value of a Variable when it is bound", async () => {
    const environment = stored({
      variables: { OPENAI_KEY: "sk-project", BASE_URL: "https://a" },
      visible: ["BASE_URL"],
    });
    const delta = edit(environment, {
      variables: { OPENAI_KEY: "[encrypted]", BASE_URL: "https://a" },
      visible: ["BASE_URL"],
      bindings: { OPENAI_KEY: "OPENAI_KEY_WORK", BASE_URL: "BASE_URL_WORK" },
    });

    const result = await applyProjectDelta(
      environment,
      delta,
      pipelineDeclaring()
    );

    expect(decrypted(result)).toEqual({
      variables: {},
      visible: [],
      bindings: { OPENAI_KEY: "OPENAI_KEY_WORK", BASE_URL: "BASE_URL_WORK" },
    });
  });

  it.each([
    { name: "to an invalid name", bindings: { OPENAI_KEY: "not a name" } },
    { name: "of an invalid name", bindings: { "not a name": "OPENAI_KEY" } },
  ])("rejects a binding $name", async ({ bindings }) => {
    const delta = diff({ variables: {} }, { variables: {}, bindings });

    const applying = applyProjectDelta(undefined, delta, pipelineDeclaring());

    await expect(applying).rejects.toBeInstanceOf(DataError);
  });

  it("drops the Variables and bindings no Node declares", async () => {
    const environment = stored({
      variables: { OPENAI_KEY: "sk-project", STALE: "old" },
      visible: ["STALE"],
    });
    const delta = edit(environment, {
      variables: { OPENAI_KEY: "[encrypted]", STALE: "old" },
      visible: ["STALE"],
      bindings: { RETRIES: "RETRIES_WORK", GONE: "OPENAI_KEY" },
    });

    const result = await applyProjectDelta(
      environment,
      delta,
      pipelineDeclaring()
    );

    expect(decrypted(result)).toEqual({
      variables: { OPENAI_KEY: "sk-project" },
      visible: [],
      bindings: { RETRIES: "RETRIES_WORK" },
    });
  });

  it("renames the ArtWorks Variables pasted from Piper v1", async () => {
    const environment = stored({ variables: { OPEN_PAAS_PASSWORD: "stored" } });
    const delta = edit(environment, {
      variables: { OPEN_PAAS_USER: "artist", OPEN_PAAS_PASSWORD: "[hidden]" },
    });

    const result = await applyProjectDelta(
      environment,
      delta,
      pipelineDeclaring()
    );

    expect(decrypted(result).variables).toEqual({
      ARTWORKS_USER: "artist",
      ARTWORKS_PASSWORD: "stored",
    });
  });

  it("takes a new value sent under a v1 name over the stored secret", async () => {
    const environment = stored({ variables: { ARTWORKS_PASSWORD: "old" } });
    const delta = edit(environment, {
      variables: {
        ARTWORKS_PASSWORD: "[encrypted]",
        OPEN_PAAS_PASSWORD: "new",
      },
    });

    const result = await applyProjectDelta(
      environment,
      delta,
      pipelineDeclaring()
    );

    expect(decrypted(result).variables).toEqual({ ARTWORKS_PASSWORD: "new" });
  });

  it("never reveals a secret through a Visible Variable of the same v1 name", async () => {
    const environment = stored({
      variables: { OPEN_PAAS_PASSWORD: "shown", ARTWORKS_PASSWORD: "secret" },
      visible: ["OPEN_PAAS_PASSWORD"],
    });
    // a client that kept only the v1 name it was shown adds a Variable
    const delta = diff(
      { variables: { OPEN_PAAS_PASSWORD: "shown" } },
      { variables: { OPEN_PAAS_PASSWORD: "shown", API_URL: "https://x" } }
    );

    const result = await applyProjectDelta(
      environment,
      delta,
      pipelineDeclaring()
    );

    expect(decrypted(result)).toEqual({
      variables: { ARTWORKS_PASSWORD: "secret", API_URL: "https://x" },
      visible: [],
      bindings: undefined,
    });
  });
});

describe("pruning a Project Environment after a pipeline edit", () => {
  it("drops the Variables no Node declares and keeps the others encrypted", () => {
    const environment = stored({
      variables: { OPENAI_KEY: "sk-project", RETRIES: 3 },
      bindings: { BASE_URL: "BASE_URL_WORK" },
    });
    const encryptedKey = environment.variables.get("OPENAI_KEY");

    const pruned = pruneProjectEnvironment(
      environment,
      pipelineDeclaring(["OPENAI_KEY"])
    );

    expect(pruned).toBe(true);
    expect(environment.variables.get("OPENAI_KEY")).toBe(encryptedKey);
    expect(decrypted(environment)).toEqual({
      variables: { OPENAI_KEY: "sk-project" },
      visible: undefined,
      bindings: undefined,
    });
  });

  it("reports nothing dropped when every Variable is declared", () => {
    const environment = stored({ variables: { OPENAI_KEY: "sk-project" } });

    const pruned = pruneProjectEnvironment(environment, pipelineDeclaring());

    expect(pruned).toBe(false);
  });
});
