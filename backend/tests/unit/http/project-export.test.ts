import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { httpProjectFixture, userToken } from "../../fixtures/http";
import { pipelineFixture } from "../../fixtures/pipeline";
import { strFromU8, unzipSync } from "fflate";
import { readPipelineSource } from "packages/pipelines/read-pipeline-source";
import { beforeEach, describe, expect, it } from "vitest";
import type { Response } from "supertest";

type StoredProject = ReturnType<typeof httpProjectFixture> & {
  team?: { _id: string };
};

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;
let stored: StoredProject[];
let filters: object[];

beforeEach(async () => {
  scenario = httpScenario();
  stored = [];
  filters = [];
  httpDoubles.teams.find.mockImplementation(() => ({
    toArray: async () => [],
  }));
  httpDoubles.projects.find.mockImplementation((filter) => {
    filters.push(filter);
    return {
      sort: () => ({
        async *[Symbol.asyncIterator]() {
          yield* stored.map((project) => structuredClone(project));
        },
      }),
    };
  });
  context = await createHttpApp([() => import("api/projects")]);
});

function project(changes: Partial<StoredProject> = {}): StoredProject {
  return { ...httpProjectFixture(), ...changes };
}

function binary(
  response: Response,
  done: (error: Error | null, body: Buffer) => void
) {
  const chunks: Buffer[] = [];
  response.on("data", (chunk: Buffer) => chunks.push(chunk));
  response.on("end", () => done(null, Buffer.concat(chunks)));
}

async function exportAll(query: Record<string, string> = {}) {
  return await context.request
    .get("/api/projects/export")
    .query(query)
    .set("user-token", userToken())
    .buffer(true)
    .parse(binary);
}

function filesOf(body: Buffer) {
  const files = unzipSync(new Uint8Array(body));
  return Object.fromEntries(
    Object.entries(files).map(([name, data]) => [name, strFromU8(data)])
  );
}

describe("exporting one Project", () => {
  it("answers a file the Pipeline import reads back", async () => {
    Object.assign(scenario.project, {
      environment: { variables: { KEY: "secret" } },
    });

    const response = await context.request
      .get("/api/projects/project-http/export")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.headers["content-disposition"]).toBe(
      'attachment; filename="Contract project.yaml"'
    );
    expect(response.headers["content-type"]).toMatch(/^text\/yaml/);
    expect(response.text).not.toContain("secret");
    const { pipeline, launchRequest } = await readPipelineSource(response.text);
    expect(pipeline.name).toBe(pipelineFixture().name);
    expect(launchRequest).not.toBeNull();
  });

  it("answers a file the import reads back with null values and a bucket", async () => {
    const launchRequest = scenario.project.launchRequest;
    Object.assign(scenario.project, {
      launchRequest: {
        ...launchRequest,
        options: { bucket: "outputs" },
        inputs: { ...launchRequest.inputs, enabled: null },
        nodes: {
          echo_node: { inputs: { enabled: null }, outputs: { result: null } },
        },
      },
    });

    const response = await context.request
      .get("/api/projects/project-http/export")
      .set("user-token", userToken());
    const { launchRequest: imported } = await readPipelineSource(response.text);

    expect(response.status).toBe(200);
    expect(imported.options.bucket).toBe("outputs");
    expect(imported.inputs.get("enabled")).toBeNull();
    expect(imported.nodes.get("echo_node").inputs.get("enabled")).toBeNull();
    expect(imported.nodes.get("echo_node").outputs.get("result")).toBeNull();
  });

  it("answers a file the import reads back with a Node's cached outputs alone", async () => {
    Object.assign(scenario.project, {
      launchRequest: {
        inputs: {},
        nodes: { echo_node: { outputs: { result: "cached" } } },
      },
    });

    const response = await context.request
      .get("/api/projects/project-http/export")
      .set("user-token", userToken());
    const { launchRequest: imported } = await readPipelineSource(response.text);

    expect(imported.nodes.get("echo_node").outputs.get("result")).toBe(
      "cached"
    );
  });

  it("refuses a user who can't open the Project", async () => {
    const response = await context.request
      .get("/api/projects/project-http/export")
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(404);
  });

  it("refuses an anonymous caller", async () => {
    const response = await context.request.get(
      "/api/projects/project-http/export"
    );

    expect(response.status).toBe(401);
  });
});

describe("exporting all Projects", () => {
  it("zips one importable file per Project, numbering clashing titles", async () => {
    stored = [
      project({ _id: "a", title: "Same title" }),
      project({ _id: "b", title: "same TITLE" }),
      project({ _id: "c", title: "Slash/and:colon" }),
    ];

    const response = await exportAll();

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("application/zip");
    expect(response.headers["content-disposition"]).toBe(
      'attachment; filename="piper-projects-2026-01-02.zip"'
    );
    const files = filesOf(response.body);
    expect(Object.keys(files)).toEqual([
      "Same title.yaml",
      "same TITLE (2).yaml",
      "Slash_and_colon.yaml",
    ]);
    const { pipeline } = await readPipelineSource(files["Same title.yaml"]);
    expect(pipeline.name).toBe(pipelineFixture().name);
  });

  it("reads the Projects the list's filters match among those the user may open", async () => {
    await exportAll({ search: "Contract", tags: "alpha", team: "personal" });

    expect(filters[0]).toMatchObject({
      title: { $regex: /Contract/i },
      tags: { $all: ["alpha"] },
      "team._id": null,
      $or: [{ "createdBy._id": "owner-user" }, { "team._id": { $in: [] } }],
    });
    expect(filters[0]).not.toHaveProperty("cursor");
  });

  it.each([
    { query: {}, archived: { archive: null } },
    { query: { archived: "true" }, archived: {} },
  ])(
    "reads the Archived Projects only when asked: $query",
    async ({ query, archived }) => {
      await exportAll(query);

      expect(filters[0]).toEqual({
        ...archived,
        $or: [{ "createdBy._id": "owner-user" }, { "team._id": { $in: [] } }],
      });
    }
  );

  it("reads every match, whatever page size or cursor the list sent", async () => {
    stored = [
      project({ _id: "a", title: "One" }),
      project({ _id: "b", title: "Two" }),
    ];

    const response = await exportAll({
      limit: "1",
      cursor: "01JF8Z3K9QW7X2M4N6P8R0T1VY",
    });

    expect(response.status).toBe(200);
    expect(Object.keys(filesOf(response.body))).toEqual([
      "One.yaml",
      "Two.yaml",
    ]);
    expect(filters[0]).not.toHaveProperty("cursor");
  });

  it("answers an empty zip when nothing matches", async () => {
    const response = await exportAll();

    expect(response.status).toBe(200);
    expect(filesOf(response.body)).toEqual({});
  });

  it("refuses an anonymous caller", async () => {
    const response = await context.request.get("/api/projects/export");

    expect(response.status).toBe(401);
  });
});
