import { toInstance, toPlain } from "core-kit/packages/transform";
import { Environment } from "models/environment";
import { decrypt, encrypt } from "packages/environment/crypt-environment";
import {
  applyGlobalUpdate,
  setGlobalVariable,
  showGlobalEnvironment,
} from "packages/environment/global-environment";
import { describe, expect, it } from "vitest";

/** A stored Global Environment: encrypted, as in Redis. */
function stored(plain: object) {
  const environment = toInstance(plain, Environment);
  encrypt(environment);
  return environment;
}

function update(plain: object) {
  return toInstance(plain, Environment);
}

function decrypted(environment: Environment) {
  const copy = toInstance(toPlain(environment), Environment);
  decrypt(copy);
  return {
    variables: Object.fromEntries(copy.variables ?? []),
    visible: copy.visible,
  };
}

describe("showing the Global Environment", () => {
  it("shows Visible Variables and hides Secret Variables", () => {
    const environment = stored({
      variables: { OPENAI_KEY: "sk-global", BASE_URL: "https://a" },
      visible: ["BASE_URL"],
    });

    const shown = showGlobalEnvironment(environment);

    expect(Object.fromEntries(shown.variables)).toEqual({
      OPENAI_KEY: "[encrypted]",
      BASE_URL: "https://a",
    });
    expect(decrypted(environment).variables.OPENAI_KEY).toBe("sk-global");
  });
});

describe("updating the Global Environment", () => {
  it("sets the sent Variables and keeps the ones not sent", () => {
    const environment = stored({ variables: { OPENAI_KEY: "sk-global" } });

    const result = applyGlobalUpdate(
      environment,
      update({ variables: { BASE_URL: "https://a" } })
    );

    expect(result.variables.get("BASE_URL")).not.toBe("https://a");
    expect(decrypted(result)).toEqual({
      variables: { OPENAI_KEY: "sk-global", BASE_URL: "https://a" },
      visible: undefined,
    });
  });

  it("starts an empty Environment when none is stored", () => {
    const result = applyGlobalUpdate(
      undefined,
      update({ variables: { RETRIES: 3 } })
    );

    expect(decrypted(result).variables).toEqual({ RETRIES: 3 });
  });

  it("leaves the stored Environment it was given unchanged", () => {
    const environment = stored({ variables: { OPENAI_KEY: "sk-global" } });
    const before = toPlain(environment);

    applyGlobalUpdate(
      environment,
      update({ variables: { OPENAI_KEY: "new" } })
    );

    expect(toPlain(environment)).toEqual(before);
  });

  it.each([{ placeholder: "[encrypted]" }, { placeholder: "[hidden]" }])(
    "skips the placeholder $placeholder, keeping the stored value",
    ({ placeholder }) => {
      const environment = stored({ variables: { OPENAI_KEY: "sk-global" } });

      const result = applyGlobalUpdate(
        environment,
        update({ variables: { OPENAI_KEY: placeholder, NEW_KEY: placeholder } })
      );

      expect(decrypted(result).variables).toEqual({ OPENAI_KEY: "sk-global" });
    }
  );

  it("drops a Secret Variable revealed without a new value", () => {
    const environment = stored({
      variables: { OPENAI_KEY: "sk-global", RETRIES: 3 },
    });

    const result = applyGlobalUpdate(
      environment,
      update({
        variables: { OPENAI_KEY: "[encrypted]" },
        visible: ["OPENAI_KEY"],
      })
    );

    expect(decrypted(result)).toEqual({
      variables: { RETRIES: 3 },
      visible: [],
    });
  });

  it("shows a Secret Variable revealed with a new value", () => {
    const environment = stored({ variables: { OPENAI_KEY: "sk-global" } });

    const result = applyGlobalUpdate(
      environment,
      update({ variables: { OPENAI_KEY: "sk-new" }, visible: ["OPENAI_KEY"] })
    );

    expect(decrypted(result)).toEqual({
      variables: { OPENAI_KEY: "sk-new" },
      visible: ["OPENAI_KEY"],
    });
  });

  it("keeps the stored visibility when the update doesn't send it", () => {
    const environment = stored({
      variables: { BASE_URL: "https://a" },
      visible: ["BASE_URL"],
    });

    const result = applyGlobalUpdate(
      environment,
      update({ variables: { BASE_URL: "https://b" } })
    );

    expect(decrypted(result)).toEqual({
      variables: { BASE_URL: "https://b" },
      visible: ["BASE_URL"],
    });
  });

  it("renames the ArtWorks Variables pasted from Piper v1 on both sides", () => {
    const environment = stored({ variables: { OPEN_PAAS_PASSWORD: "stored" } });

    const result = applyGlobalUpdate(
      environment,
      update({ variables: { OPEN_PAAS_USER: "artist" } })
    );

    expect(decrypted(result).variables).toEqual({
      ARTWORKS_USER: "artist",
      ARTWORKS_PASSWORD: "stored",
    });
  });
});

describe("setting one Global Variable", () => {
  it("stores the value encrypted next to the others", async () => {
    const environment = stored({ variables: { OPENAI_KEY: "sk-global" } });

    const result = await setGlobalVariable(
      environment,
      "BASE_URL",
      "https://a"
    );

    expect(result.variables.get("BASE_URL")).not.toBe("https://a");
    expect(decrypted(result).variables).toEqual({
      OPENAI_KEY: "sk-global",
      BASE_URL: "https://a",
    });
  });

  it("stores a value that reads like a placeholder as given", async () => {
    const environment = stored({ variables: { OPENAI_KEY: "sk-global" } });

    const result = await setGlobalVariable(
      environment,
      "OPENAI_KEY",
      "[encrypted]"
    );

    expect(decrypted(result).variables).toEqual({ OPENAI_KEY: "[encrypted]" });
  });

  it("gives a v1 name its current name", async () => {
    const result = await setGlobalVariable(
      undefined,
      "OPEN_PAAS_USER",
      "artist"
    );

    expect(decrypted(result).variables).toEqual({ ARTWORKS_USER: "artist" });
  });
});
