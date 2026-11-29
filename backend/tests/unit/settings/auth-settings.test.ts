import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { settings, users, redis, subscriber } = vi.hoisted(() => {
  const subscriber = {
    on: vi.fn(),
    connect: vi.fn(),
    subscribe: vi.fn(),
  };
  return {
    settings: { findOne: vi.fn(), insertOne: vi.fn(), replaceOne: vi.fn() },
    users: { countDocuments: vi.fn() },
    redis: { publish: vi.fn(), duplicate: vi.fn(() => subscriber) },
    subscriber,
  };
});

vi.mock("app/mongo", () => ({ default: { settings, users } }));
vi.mock("core-kit/packages/redis", () => ({ default: redis }));

const NOW = new Date("2026-11-30T12:00:00.000Z");

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  settings.findOne.mockResolvedValue(null);
  settings.insertOne.mockResolvedValue({ acknowledged: true });
  settings.replaceOne.mockResolvedValue({ acknowledged: true });
  redis.duplicate.mockReturnValue(subscriber);
});

afterEach(() => {
  vi.useRealTimers();
});

async function service() {
  return import("packages/settings/auth-settings");
}

describe("reading the auth settings", () => {
  it("falls back to the defaults while nothing is stored", async () => {
    const { getAuthSettings } = await service();

    const result = await getAuthSettings();

    expect(result).toMatchObject({
      password: true,
      signup: false,
      ssoCreateAccounts: true,
      sso: { enabled: false, issuer: "", clientId: "", label: "SSO" },
    });
  });

  it("fills fields a stored document lacks", async () => {
    settings.findOne.mockResolvedValue({
      _id: "auth",
      signup: true,
      sso: { enabled: true, issuer: "https://sso.test/" },
    });
    const { getAuthSettings } = await service();

    const result = await getAuthSettings();

    expect(result).toMatchObject({
      password: true,
      signup: true,
      sso: { enabled: true, issuer: "https://sso.test/", label: "SSO" },
    });
  });

  it("keeps them in memory for 30 seconds", async () => {
    const { getAuthSettings } = await service();
    await getAuthSettings();

    vi.setSystemTime(new Date(NOW.getTime() + 29_000));
    await getAuthSettings();
    const cachedReads = settings.findOne.mock.calls.length;
    vi.setSystemTime(new Date(NOW.getTime() + 30_000));
    await getAuthSettings();

    expect(cachedReads).toBe(1);
    expect(settings.findOne).toHaveBeenCalledTimes(2);
  });

  it("reads again after a failed read", async () => {
    settings.findOne.mockRejectedValueOnce(new Error("mongo down"));
    const { getAuthSettings } = await service();
    await expect(getAuthSettings()).rejects.toThrow("mongo down");

    const result = await getAuthSettings();

    expect(result.password).toBe(true);
  });

  it("reloads on a settings:changed message", async () => {
    const { getAuthSettings, watchSettingsChanges } = await service();
    await watchSettingsChanges();
    await getAuthSettings();
    settings.findOne.mockResolvedValue({ _id: "auth", password: false });
    const [[channel, listener]] = subscriber.subscribe.mock.calls;

    listener("auth");
    const result = await getAuthSettings();

    expect(channel).toBe("settings:changed");
    expect(result.password).toBe(false);
  });

  it("subscribes once however often it is asked", async () => {
    const { watchSettingsChanges } = await service();

    await Promise.all([watchSettingsChanges(), watchSettingsChanges()]);

    expect(redis.duplicate).toHaveBeenCalledTimes(1);
    expect(subscriber.subscribe).toHaveBeenCalledTimes(1);
  });
});

describe("break-glass from the CLI", () => {
  it("turns password sign-in back on and tells every process", async () => {
    settings.findOne.mockResolvedValue({
      _id: "auth",
      password: false,
      sso: { enabled: true, issuer: "https://sso.test/", clientId: "piper" },
    });
    const { setPasswordAuth } = await import(
      "packages/settings/update-auth-settings"
    );

    await setPasswordAuth(true, "cli");

    const [[filter, document]] = settings.replaceOne.mock.calls;
    expect(filter).toEqual({ _id: "auth" });
    expect(document).toMatchObject({
      password: true,
      sso: { enabled: true, issuer: "https://sso.test/" },
      updatedAt: NOW,
      updatedBy: "cli",
    });
    expect(redis.publish).toHaveBeenCalledWith("settings:changed", "auth");
  });

  it("keeps one way to sign in", async () => {
    const { setPasswordAuth } = await import(
      "packages/settings/update-auth-settings"
    );

    const result = setPasswordAuth(false, "cli");

    await expect(result).rejects.toMatchObject({
      details: { code: "no_sign_in_method" },
    });
    expect(settings.replaceOne).not.toHaveBeenCalled();
  });
});

describe("seeding from the old variables", () => {
  async function seed(env: object) {
    const { seedAuthSettings } = await import(
      "packages/settings/seed-auth-settings"
    );
    return seedAuthSettings(env);
  }

  it("writes the document once from the variables", async () => {
    const result = await seed({
      OIDC_AUTH: "yes",
      OIDC_ISSUER: "https://sso.test/",
      OIDC_CLIENT_ID: "piper",
      OIDC_CLIENT_SECRET: "client-secret",
      OIDC_LABEL: "Authentik",
      ALLOW_SIGNUP: "yes",
    });

    expect(result).toBe("seeded");
    const [[document]] = settings.insertOne.mock.calls;
    const { decryptSecret } = await import(
      "packages/environment/crypt-environment"
    );
    expect(document).toMatchObject({
      _id: "auth",
      password: true,
      signup: true,
      ssoCreateAccounts: true,
      sso: {
        enabled: true,
        issuer: "https://sso.test/",
        clientId: "piper",
        label: "Authentik",
      },
      updatedAt: NOW,
      updatedBy: "migration",
    });
    expect(decryptSecret(document.sso.clientSecret)).toBe("client-secret");
    expect(redis.publish).toHaveBeenCalledWith("settings:changed", "auth");
  });

  it("keeps a document that already exists", async () => {
    settings.insertOne.mockRejectedValue({ code: 11000 });

    const result = await seed({ ALLOW_SIGNUP: "yes" });

    expect(result).toBe("exists");
    expect(redis.publish).not.toHaveBeenCalled();
  });

  it("writes nothing when no variable is set", async () => {
    const result = await seed({});

    expect(result).toBe("nothing to seed");
    expect(settings.insertOne).not.toHaveBeenCalled();
  });

  it("seeds SSO off and the default label from partial variables", async () => {
    await seed({ OIDC_ISSUER: "https://sso.test/" });

    const [[document]] = settings.insertOne.mock.calls;
    expect(document.sso).toEqual({
      enabled: false,
      issuer: "https://sso.test/",
      clientId: "",
      label: "SSO",
    });
    expect(document.signup).toBe(false);
  });
});
