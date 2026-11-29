import { createClient } from "@redis/client";
import { MONGO_DB, MONGO_URL } from "consts/core";
import { MongoClient } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Another process: its own Mongo and Redis clients.
const mongo = new MongoClient(MONGO_URL);
const publisher = createClient({ url: process.env.REDIS_URL });

async function eventually<T>(read: () => Promise<T>, done: (v: T) => boolean) {
  const deadline = Date.now() + 5000;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe("auth settings reload", () => {
  beforeAll(async () => {
    await mongo.connect();
    await publisher.connect();
    await mongo.db(MONGO_DB).collection("settings").deleteMany({});
  });

  afterAll(async () => {
    await mongo.db(MONGO_DB).collection("settings").deleteMany({});
    await publisher.quit();
    await mongo.close();
  });

  it("reloads on a settings:changed message from another process", async () => {
    const { getAuthSettings, watchSettingsChanges } = await import(
      "packages/settings/auth-settings"
    );
    await watchSettingsChanges();
    const before = await getAuthSettings();
    await mongo
      .db(MONGO_DB)
      .collection<{ _id: string }>("settings")
      .insertOne({ _id: "auth", password: true, signup: true } as never);
    const cached = await getAuthSettings();

    await publisher.publish("settings:changed", "auth");
    const after = await eventually(getAuthSettings, (s) => s.signup);

    expect(before.signup).toBe(false);
    expect(cached.signup).toBe(false);
    expect(after.signup).toBe(true);
  });
});
