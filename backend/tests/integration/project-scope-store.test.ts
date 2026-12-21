import "./runtime";
import mongo from "app/mongo";
import redis from "app/redis";
import { ProjectScope } from "models/project-scope";
import { User } from "models/user";
import { projectScope } from "packages/projects/project-scope";
import {
  readProjectScope,
  writeProjectScope,
} from "packages/projects/scope-store";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

// A Project's Scope in Mongo and its Redis copy (ADR 0034).
const BY = new User({ _id: "owner-user" });

async function storedProject(scope?: object) {
  const _id = `project-${randomUUID()}`;
  await mongo.projects.insertOne({
    _id,
    title: _id,
    ...(scope && { scope }),
  } as never);
  return _id;
}

describe("a Project's Scope store", () => {
  it("builds a missing Redis copy from the Project", async () => {
    const project = await storedProject({ id: "scope_api", maxConcurrent: 3 });

    const scope = await projectScope(project);

    expect(scope).toEqual({
      id: "scope_api",
      activated: true,
      maxConcurrent: 3,
    });
    expect(await redis.get(`project:${project}:scope`)).toBe(
      JSON.stringify({ id: "scope_api", maxConcurrent: 3 })
    );
  });

  it("keeps a Project without a Scope as none, read from Redis after", async () => {
    const project = await storedProject();
    await readProjectScope(project);
    await mongo.projects.updateOne(
      { _id: project },
      { $set: { scope: { id: "scope_late", maxConcurrent: 1 } } }
    );

    const scope = await projectScope(project);

    expect(scope).toBeUndefined();
    expect(await redis.get(`project:${project}:scope`)).toBe("none");
  });

  it("writes a saved Scope to the Project and its copy, and clears both", async () => {
    const project = await storedProject();

    await writeProjectScope(
      project,
      new ProjectScope({ id: "scope_api", maxConcurrent: 2 }),
      BY
    );
    const saved = await projectScope(project);
    const stored = await mongo.projects.findOne({ _id: project });
    await writeProjectScope(project, null, BY);

    expect(saved).toMatchObject({ id: "scope_api", maxConcurrent: 2 });
    expect(stored?.["scope"]).toEqual({ id: "scope_api", maxConcurrent: 2 });
    expect(await projectScope(project)).toBeUndefined();
    expect(
      (await mongo.projects.findOne({ _id: project }))?.["scope"]
    ).toBeUndefined();
  });

  it("answers no Scope for a Deploy without a Project, or a gone one", async () => {
    expect(await projectScope(undefined)).toBeUndefined();
    expect(await projectScope(`gone-${randomUUID()}`)).toBeUndefined();
  });
});
