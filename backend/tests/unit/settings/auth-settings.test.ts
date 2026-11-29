import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { settings, users, redis, subscriber } = vi.hoisted(() => {
  const subscriber = {
    on: vi.fn(),
    connect: vi.fn(),
    subscribe: vi.fn(),
  };
  return {
    settings: { findOne: vi.fn(), insertOne: vi.fn(), replaceOne: vi.fn() },
    users: { countDocuments: vi.fn(), updateMany: vi.fn() },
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
  users.updateMany.mockResolvedValue({ modifiedCount: 0 });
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

describe("seeding from the old variables on the first load", () => {
  function stubLegacyEnv() {
    vi.stubEnv("OIDC_AUTH", "yes");
    vi.stubEnv("OIDC_ISSUER", "https://sso.test/");
    vi.stubEnv("OIDC_CLIENT_ID", "piper");
    vi.stubEnv("OIDC_CLIENT_SECRET", "client-secret");
    vi.stubEnv("OIDC_LABEL", "Authentik");
    vi.stubEnv("ALLOW_SIGNUP", "yes");
  }

  /** Mongo that keeps what is inserted, as the next read sees it. */
  function storeInserts() {
    let stored: object | null = null;
    settings.findOne.mockImplementation(async () => stored);
    settings.insertOne.mockImplementation(async (document) => {
      stored = document;
      return { acknowledged: true };
    });
  }

  it("writes the document from the variables and uses it", async () => {
    stubLegacyEnv();
    storeInserts();
    const { getAuthSettings } = await service();

    const result = await getAuthSettings();

    expect(settings.insertOne).toHaveBeenCalledTimes(1);
    const [[document]] = settings.insertOne.mock.calls;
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
      updatedBy: "env",
    });
    const { decryptSecret } = await import(
      "packages/environment/crypt-environment"
    );
    expect(decryptSecret(document.sso.clientSecret)).toBe("client-secret");
    expect(result).toMatchObject({
      signup: true,
      sso: { enabled: true, issuer: "https://sso.test/" },
    });
  });

  it("gives identities linked before ADR 0014 the old issuer", async () => {
    stubLegacyEnv();
    vi.stubEnv("OIDC_ISSUER", " https://sso.test/ ");
    storeInserts();
    const { getAuthSettings } = await service();

    await getAuthSettings();

    expect(users.updateMany).toHaveBeenCalledWith(
      {
        identities: {
          $elemMatch: { provider: "oidc", issuer: { $exists: false } },
        },
      },
      { $set: { "identities.$[identity].issuer": "https://sso.test/" } },
      {
        arrayFilters: [
          {
            "identity.provider": "oidc",
            "identity.issuer": { $exists: false },
          },
        ],
      }
    );
    expect(settings.insertOne.mock.calls[0][0].sso.issuer).toBe(
      "https://sso.test/"
    );
  });

  it("backfills nothing without an old issuer", async () => {
    vi.stubEnv("ALLOW_SIGNUP", "yes");
    storeInserts();
    const { getAuthSettings } = await service();

    await getAuthSettings();

    expect(users.updateMany).not.toHaveBeenCalled();
  });

  it("never overwrites a stored document", async () => {
    stubLegacyEnv();
    settings.findOne.mockResolvedValue({ _id: "auth", signup: false });
    const { getAuthSettings } = await service();

    const result = await getAuthSettings();

    expect(settings.insertOne).not.toHaveBeenCalled();
    expect(users.updateMany).not.toHaveBeenCalled();
    expect(result.sso.enabled).toBe(false);
  });

  it("uses what another process stored first", async () => {
    stubLegacyEnv();
    settings.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ _id: "auth", password: false, signup: false });
    settings.insertOne.mockRejectedValue({ code: 11000 });
    const { getAuthSettings } = await service();

    const result = await getAuthSettings();

    expect(result).toMatchObject({ password: false, signup: false });
  });

  it("inserts once for concurrent reads in one process", async () => {
    stubLegacyEnv();
    storeInserts();
    const { getAuthSettings } = await service();

    await Promise.all([getAuthSettings(), getAuthSettings()]);

    expect(settings.insertOne).toHaveBeenCalledTimes(1);
  });

  it("writes nothing when no variable is set", async () => {
    const { getAuthSettings } = await service();

    const result = await getAuthSettings();

    expect(settings.insertOne).not.toHaveBeenCalled();
    expect(result.password).toBe(true);
  });

  it("seeds SSO off and the default label from partial variables", async () => {
    vi.stubEnv("OIDC_ISSUER", "https://sso.test/");
    storeInserts();
    const { getAuthSettings } = await service();

    await getAuthSettings();

    const [[document]] = settings.insertOne.mock.calls;
    expect(document.sso).toEqual({
      enabled: false,
      issuer: "https://sso.test/",
      clientId: "",
      label: "SSO",
    });
    expect(document.signup).toBe(false);
  });

  it("fails the read on another storage error, so the next one retries", async () => {
    stubLegacyEnv();
    settings.insertOne.mockRejectedValueOnce(new Error("mongo down"));
    const { getAuthSettings } = await service();
    await expect(getAuthSettings()).rejects.toThrow("mongo down");
    storeInserts();

    const result = await getAuthSettings();

    expect(result.sso.enabled).toBe(true);
  });
});
