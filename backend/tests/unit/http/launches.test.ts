import {
  history,
  httpDoubles,
  liveState,
  liveStore,
} from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import {
  HTTP_TEST_TIME,
  httpProjectFixture,
  userToken,
} from "../../fixtures/http";
import { launchFixture } from "../../fixtures/launch";
import {
  launchExpired,
  LAUNCH_INTERRUPTED,
} from "packages/launches/live-state/keys";
import { beforeEach, describe, expect, it, vi } from "vitest";

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  context = await createHttpApp([
    () => import("api/projects/launch-project"),
    () => import("api/launches/interrupt-launch"),
  ]);
});

describe("project launch HTTP contract", () => {
  it("merges stored launch inputs with the request and starts the real launch logic", async () => {
    const response = await context.request
      .post("/api/projects/project-http/launch")
      .set("user-token", userToken())
      .send({ inputs: { text: "override" } });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      _id: "http-generated-id",
      launchedBy: { _id: "owner-user" },
      launchedAt: HTTP_TEST_TIME.toISOString(),
      launchRequest: { inputs: { enabled: false, count: 0, text: "override" } },
      options: { notify: true },
    });
    expect(response.body).not.toHaveProperty("pipeline");
    expect(history.stored()).toMatchObject([{ _id: "http-generated-id" }]);
    const launch = await liveState.get("http-generated-id");
    expect(
      await liveState.inputs(
        launch._id,
        "echo_node",
        launch.pipeline.nodes.get("echo_node").inputs
      )
    ).toMatchObject({ count: 0, text: "override" });
    expect(httpDoubles.plans.rapid).toHaveBeenCalledExactlyOnceWith(
      { launch: "http-generated-id", node: "echo_node" },
      { jobId: expect.stringMatching(/^node-/) }
    );
    expect(httpDoubles.execute).not.toHaveBeenCalled();
  });

  it("starts at once, outside the project's scope (ADR 0034)", async () => {
    httpDoubles.projects.findOne.mockResolvedValue({
      ...httpProjectFixture(),
      scope: { id: "scope_api", maxConcurrent: 1 },
    });

    const response = await context.request
      .post("/api/projects/project-http/launch")
      .set("user-token", userToken())
      .send({});

    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty("scope");
    expect(httpDoubles.plans.rapid).toHaveBeenCalledOnce();
  });

  it("lets an admin launch another user's project", async () => {
    const user = "admin-user";

    const response = await context.request
      .post("/api/projects/project-http/launch")
      .set("user-token", userToken(user))
      .send({});

    expect(response.status).toBe(200);
    expect(response.body.launchedBy._id).toBe(user);
    expect(history.stored()).toMatchObject([{ _id: "http-generated-id" }]);
  });

  it("hides a project from a non-owner without launching it", async () => {
    const response = await context.request
      .post("/api/projects/project-http/launch")
      .set("user-token", userToken("other-user"))
      .send({});

    expect(response.status).toBe(404);
    expect(history.stored()).toEqual([]);
    expect(httpDoubles.plans.rapid).not.toHaveBeenCalled();
  });

  it.each([
    { kind: "an anonymous", headers: {}, status: 401 },
    {
      kind: "an invalid token",
      headers: { "user-token": "invalid" },
      status: 401,
    },
  ])("rejects $kind launch request", async ({ headers, status }) => {
    const response = await context.request
      .post("/api/projects/project-http/launch")
      .set(headers)
      .send({});

    expect(response.status).toBe(status);
    expect(httpDoubles.projects.findOne).not.toHaveBeenCalled();
    expect(history.stored()).toEqual([]);
    expect(httpDoubles.plans.rapid).not.toHaveBeenCalled();
  });

  it("rejects a launch for a missing project", async () => {
    httpDoubles.projects.findOne.mockResolvedValue(null);

    const response = await context.request
      .post("/api/projects/missing/launch")
      .set("user-token", userToken())
      .send({});

    expect(response.status).toBe(404);
    expect(history.stored()).toEqual([]);
  });

  it.each([{ inputs: null }, { nodes: null }])(
    "validates the merged launch request %j",
    async (body) => {
      const response = await context.request
        .post("/api/projects/project-http/launch")
        .set("user-token", userToken())
        .send(body);

      expect(response.status).toBe(400);
      expect(history.stored()).toEqual([]);
      expect(liveStore.keys()).toEqual([]);
    }
  );

  it("maps launch persistence failures to 500 without scheduling nodes", async () => {
    const failure = new Error("database offline");
    vi.spyOn(history, "add").mockRejectedValue(failure);

    const response = await context.request
      .post("/api/projects/project-http/launch")
      .set("user-token", userToken())
      .send({});

    expect(response.status).toBe(500);
    expect(httpDoubles.captureException).toHaveBeenCalledExactlyOnceWith(
      failure,
      { user: { id: expect.any(String) } }
    );
    expect(httpDoubles.plans.rapid).not.toHaveBeenCalled();
  });
});

async function storeLaunch() {
  await liveState.create(
    Object.assign(launchFixture(), { _id: "launch-http" }),
    []
  );
}

describe("launch interruption contract", () => {
  beforeEach(() => {
    history.seed({
      _id: "launch-http",
      launchedBy: { _id: "owner-user" },
      project: {},
    });
  });

  it("sets an expiring interruption marker for the launching user", async () => {
    await storeLaunch();

    const response = await context.request
      .post("/api/launches/launch-http/interrupt")
      .set("user-token", userToken());

    expect(response.status).toBe(204);
    expect(await liveState.interruptedAt("launch-http")).toEqual(
      HTTP_TEST_TIME
    );
    expect(liveStore.ttl(LAUNCH_INTERRUPTED("launch-http"))).toBe(
      launchExpired()
    );
    expect(await liveState.interruptCause("launch-http")).toBe("user");
    // the API server sends no streams: a worker records the interrupted run
    expect(httpDoubles.plans.interrupted).toHaveBeenCalledExactlyOnceWith({
      launch: "launch-http",
    });
  });

  it("interrupts child launches recursively", async () => {
    await storeLaunch();
    history.seed(
      { _id: "child-1", parent: "launch-http" },
      { _id: "grandchild-1", parent: "child-1" },
      { _id: "unrelated-1", parent: "launch-other" }
    );

    const response = await context.request
      .post("/api/launches/launch-http/interrupt")
      .set("user-token", userToken());

    expect(response.status).toBe(204);
    for (const launch of ["launch-http", "child-1", "grandchild-1"]) {
      expect(await liveState.interruptedAt(launch)).toEqual(HTTP_TEST_TIME);
      expect(httpDoubles.plans.interrupted).toHaveBeenCalledWith({ launch });
    }
    expect(await liveState.interruptedAt("unrelated-1")).toBeNull();
    expect(await liveState.interruptCause("child-1")).toBe(
      "parent_interrupted"
    );
  });

  it("interrupts the launch even when its metrics cannot be planned", async () => {
    await storeLaunch();
    httpDoubles.plans.interrupted.mockRejectedValue(new Error("queue down"));

    const response = await context.request
      .post("/api/launches/launch-http/interrupt")
      .set("user-token", userToken());

    expect(response.status).toBe(204);
    expect(await liveState.interruptedAt("launch-http")).toEqual(
      HTTP_TEST_TIME
    );
  });

  it("rejects interruption of a missing launch", async () => {
    const response = await context.request
      .post("/api/launches/missing/interrupt")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
    expect(await liveState.interruptedAt("missing")).toBeNull();
  });

  it("rejects anonymous interruption before reading Redis", async () => {
    const exec = vi.spyOn(liveStore, "exec");

    const response = await context.request.post(
      "/api/launches/launch-http/interrupt"
    );

    expect(response.status).toBe(401);
    expect(exec).not.toHaveBeenCalled();
  });
});
