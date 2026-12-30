import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import {
  HTTP_TEST_TIME,
  httpUserFixture,
  userToken,
} from "../../fixtures/http";
import { S3_BASE_URL } from "consts/s3";
import { MongoServerError } from "mongodb";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";

// The project's pipeline (fixtures/pipeline) has a required boolean "enabled",
// an integer "count", a string "text" and a json output "result".
const URL = "/api/projects/project-http/test-cases";
const CASE_ID = "01J00000000000000000000001";

const LOCK = {
  createdBy: { _id: "admin-user" },
  createdAt: new Date("2025-02-01T00:00:00.000Z"),
};
const LOCKED_MESSAGE =
  "This project is locked: only an admin can change its tests";

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  scenario = httpScenario();
  context = await createHttpApp([() => import("api/projects/test-cases")]);
});

function requestBody(changes: object = {}) {
  return {
    name: "Happy path",
    inputs: { enabled: false, count: 0, text: "hello" },
    checks: [{ output: "result", kind: "equals", expected: '{"a":1}' }],
    ...changes,
  };
}

function storedCase(changes: object = {}) {
  return {
    _id: CASE_ID,
    project: "project-http",
    ...requestBody(),
    createdAt: new Date("2025-02-01T00:00:00.000Z"),
    createdBy: { _id: "owner-user" },
    updatedAt: new Date("2025-03-01T00:00:00.000Z"),
    ...changes,
  };
}

/** Shares the project with a Team that has a member and a viewer. */
function shareWithTeam() {
  const roles = { members: "member-user", viewers: "viewer-user" };
  scenario.users.set("member-user", httpUserFixture("member-user"));
  scenario.users.set("viewer-user", httpUserFixture("viewer-user"));
  Object.assign(scenario.project, { team: { _id: "team-a" } });
  httpDoubles.teams.findOne.mockImplementation(async (query) =>
    Object.entries(roles).some(([role, user]) => query[role] === user)
      ? { _id: "team-a" }
      : null
  );
}

function duplicateKey(keyPattern: object) {
  return new MongoServerError({
    message: "duplicate",
    code: 11000,
    keyPattern,
  });
}

const READS = [
  { method: "get", path: URL },
  { method: "get", path: `${URL}/${CASE_ID}` },
] as const;

const WRITES = [
  { method: "post", path: URL },
  { method: "put", path: `${URL}/${CASE_ID}` },
  { method: "delete", path: `${URL}/${CASE_ID}` },
] as const;

function expectNoWrite() {
  expect(httpDoubles.testCases.insertOne).not.toHaveBeenCalled();
  expect(httpDoubles.testCases.findOneAndUpdate).not.toHaveBeenCalled();
  expect(httpDoubles.testCases.deleteOne).not.toHaveBeenCalled();
}

describe("access to Test Cases", () => {
  it.each(["owner-user", "member-user", "viewer-user", "admin-user"])(
    "lets %s read them",
    async (user) => {
      shareWithTeam();
      httpDoubles.testCases.findOne.mockResolvedValue(storedCase());

      const list = await context.request
        .get(URL)
        .set("user-token", userToken(user));
      const one = await context.request
        .get(`${URL}/${CASE_ID}`)
        .set("user-token", userToken(user));

      expect(list.status).toBe(200);
      expect(one.status).toBe(200);
    }
  );

  it.each(["owner-user", "member-user", "admin-user"])(
    "lets %s add, change and delete them",
    async (user) => {
      shareWithTeam();
      httpDoubles.testCases.findOneAndUpdate.mockResolvedValue(storedCase());

      const added = await context.request
        .post(URL)
        .set("user-token", userToken(user))
        .send(requestBody());
      const updated = await context.request
        .put(`${URL}/${CASE_ID}`)
        .set("user-token", userToken(user))
        .send(requestBody());
      const deleted = await context.request
        .delete(`${URL}/${CASE_ID}`)
        .set("user-token", userToken(user));

      expect(added.status).toBe(200);
      expect(updated.status).toBe(200);
      expect(deleted.status).toBe(204);
    }
  );

  it.each(WRITES)(
    "refuses $method $path to a Team viewer",
    async ({ method, path }) => {
      shareWithTeam();

      const response = await context.request[method](path)
        .set("user-token", userToken("viewer-user"))
        .send(requestBody());

      expect(response.status).toBe(403);
      expectNoWrite();
    }
  );

  it.each([...READS, ...WRITES])(
    "hides the project from another user on $method $path",
    async ({ method, path }) => {
      const response = await context.request[method](path)
        .set("user-token", userToken("other-user"))
        .send(requestBody());

      expect(response.status).toBe(404);
      expect(httpDoubles.testCases.find).not.toHaveBeenCalled();
      expect(httpDoubles.testCases.findOne).not.toHaveBeenCalled();
      expectNoWrite();
    }
  );

  it.each(
    ["owner-user", "member-user"].flatMap((user) =>
      WRITES.map((write) => ({ user, ...write }))
    )
  )(
    "refuses $method $path to $user on a locked project",
    async ({ user, method, path }) => {
      shareWithTeam();
      Object.assign(scenario.project, { lock: LOCK });

      const response = await context.request[method](path)
        .set("user-token", userToken(user))
        .send(requestBody());

      expect(response.status).toBe(403);
      expect(response.text).toBe(LOCKED_MESSAGE);
      expectNoWrite();
    }
  );

  it.each([
    { user: "viewer-user", status: 403, text: "You can only view this project" },
    { user: "other-user", status: 404, text: expect.any(String) },
  ])(
    "answers $status to $user on a locked project as on any other",
    async ({ user, status, text }) => {
      shareWithTeam();
      Object.assign(scenario.project, { lock: LOCK });

      const response = await context.request
        .post(URL)
        .set("user-token", userToken(user))
        .send(requestBody());

      expect(response.status).toBe(status);
      expect(response.text).toEqual(text);
      expectNoWrite();
    }
  );

  it.each(WRITES)(
    "lets an admin $method $path on a locked project",
    async ({ method, path }) => {
      Object.assign(scenario.project, { lock: LOCK });
      httpDoubles.testCases.findOneAndUpdate.mockResolvedValue(storedCase());

      const response = await context.request[method](path)
        .set("user-token", userToken("admin-user"))
        .send(requestBody());

      expect(response.status).toBe(method === "delete" ? 204 : 200);
    }
  );

  it.each(["owner-user", "member-user", "viewer-user"])(
    "lets %s read them on a locked project",
    async (user) => {
      shareWithTeam();
      Object.assign(scenario.project, { lock: LOCK });

      const response = await context.request
        .get(URL)
        .set("user-token", userToken(user));

      expect(response.status).toBe(200);
    }
  );

  it.each([...READS, ...WRITES])(
    "requires a login on $method $path",
    async ({ method, path }) => {
      const response = await context.request[method](path).send(requestBody());

      expect(response.status).toBe(401);
      expectNoWrite();
    }
  );
});

describe("reading Test Cases", () => {
  it("lists the project's cases newest first, 50 by default", async () => {
    httpDoubles.testCasesCursor.toArray.mockResolvedValue([storedCase()]);

    const response = await context.request
      .get(URL)
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      {
        ...requestBody(),
        _id: CASE_ID,
        project: "project-http",
        createdAt: "2025-02-01T00:00:00.000Z",
        createdBy: { _id: "owner-user" },
        updatedAt: "2025-03-01T00:00:00.000Z",
      },
    ]);
    expect(httpDoubles.testCases.find).toHaveBeenCalledExactlyOnceWith({
      project: "project-http",
    });
    expect(httpDoubles.testCasesCursor.sort).toHaveBeenCalledWith({ _id: -1 });
    expect(httpDoubles.testCasesCursor.limit).toHaveBeenCalledWith(50);
  });

  it("pages by the cursor with the asked size", async () => {
    const response = await context.request
      .get(`${URL}?cursor=${CASE_ID}&limit=100`)
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
    expect(httpDoubles.testCases.find).toHaveBeenCalledExactlyOnceWith({
      project: "project-http",
      _id: { $lt: CASE_ID },
    });
    expect(httpDoubles.testCasesCursor.limit).toHaveBeenCalledWith(100);
  });

  it.each(["limit=0", "limit=101", "limit=1.5", "limit=ten", "cursor=short"])(
    "rejects %s with 400",
    async (query) => {
      const response = await context.request
        .get(`${URL}?${query}`)
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(httpDoubles.testCases.find).not.toHaveBeenCalled();
    }
  );

  it("returns a case of the project", async () => {
    httpDoubles.testCases.findOne.mockResolvedValue(storedCase());

    const response = await context.request
      .get(`${URL}/${CASE_ID}`)
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ _id: CASE_ID, ...requestBody() });
    expect(httpDoubles.testCases.findOne).toHaveBeenCalledExactlyOnceWith({
      _id: CASE_ID,
      project: "project-http",
    });
  });

  it("answers 404 for a missing case", async () => {
    const response = await context.request
      .get(`${URL}/${CASE_ID}`)
      .set("user-token", userToken());

    expect(response.status).toBe(404);
  });
});

describe("adding a Test Case", () => {
  it("stores the case and returns it", async () => {
    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send(
        requestBody({ name: "  Happy path  ", description: "  Why it is  " })
      );

    const expected = {
      ...requestBody(),
      _id: "http-generated-cursor",
      project: "project-http",
      description: "Why it is",
      createdBy: { _id: "owner-user" },
    };
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      ...expected,
      createdAt: HTTP_TEST_TIME.toISOString(),
      updatedAt: HTTP_TEST_TIME.toISOString(),
    });
    expect(httpDoubles.testCases.insertOne).toHaveBeenCalledExactlyOnceWith({
      ...expected,
      createdAt: HTTP_TEST_TIME,
      updatedAt: HTTP_TEST_TIME,
    });
  });

  it("stores no empty inputs, description or expected of produced", async () => {
    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send({
        name: "Sparse",
        description: "   ",
        inputs: { enabled: true, count: null, text: "" },
        checks: [{ output: "result", kind: "produced", expected: "ignored" }],
      });

    const stored = httpDoubles.testCases.insertOne.mock.calls[0][0];
    expect(response.status).toBe(200);
    expect(stored.inputs).toEqual({ enabled: true });
    expect(stored.checks).toEqual([{ output: "result", kind: "produced" }]);
    expect(stored).not.toHaveProperty("description");
  });

  it.each([
    { kind: "a name of 100 characters", changes: { name: "n".repeat(100) } },
    {
      kind: "a description of 1000 characters",
      changes: { description: "d".repeat(1000) },
    },
    { kind: "no checks", changes: { checks: undefined } },
  ])("accepts $kind", async ({ changes }) => {
    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send(requestBody(changes));

    expect(response.status).toBe(200);
    expect(httpDoubles.testCases.insertOne).toHaveBeenCalledOnce();
  });

  it.each([
    { kind: "no name", changes: { name: undefined } },
    { kind: "a blank name", changes: { name: "   " } },
    { kind: "a long name", changes: { name: "n".repeat(101) } },
    {
      kind: "a long description",
      changes: { description: "d".repeat(1001) },
    },
    { kind: "a null check", changes: { checks: [null] } },
  ])("rejects $kind with 400", async ({ changes }) => {
    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send(requestBody(changes));

    expect(response.status).toBe(400);
    expect(httpDoubles.testCases.insertOne).not.toHaveBeenCalled();
  });

  it.each([
    {
      kind: "a missing required input",
      changes: { inputs: { enabled: "" } },
      details: ['Required input "enabled" has no value'],
    },
    {
      kind: "an unknown input",
      changes: { inputs: { enabled: true, other: 1 } },
      details: ['The pipeline has no input "other"'],
    },
    {
      kind: "a value of the wrong type",
      changes: { inputs: { enabled: true, count: "5" } },
      details: ['Input "count" must be integer'],
    },
    {
      kind: "a Check the output does not take",
      changes: {
        checks: [{ output: "result", kind: "contains", expected: "a" }],
      },
      details: ['Output "result" (json) can\'t be checked with "contains"'],
    },
    {
      kind: "an expected value that is not JSON",
      changes: {
        checks: [{ output: "result", kind: "equals", expected: "{" }],
      },
      details: ['The expected value of output "result" must be valid JSON'],
    },
  ])("lists the problem of $kind", async ({ changes, details }) => {
    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send(requestBody(changes));

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      message: "The test case doesn't fit the pipeline",
      details,
    });
    expect(httpDoubles.testCases.insertOne).not.toHaveBeenCalled();
  });

  it.each([
    { count: 49, status: 200, inserts: 1 },
    { count: 50, status: 400, inserts: 0 },
  ])(
    "answers $status when the project holds $count cases",
    async ({ count, status, inserts }) => {
      httpDoubles.testCases.countDocuments.mockResolvedValue(count);

      const response = await context.request
        .post(URL)
        .set("user-token", userToken())
        .send(requestBody());

      expect(response.status).toBe(status);
      expect(httpDoubles.testCases.insertOne).toHaveBeenCalledTimes(inserts);
      expect(httpDoubles.testCases.countDocuments).toHaveBeenCalledWith({
        project: "project-http",
      });
    }
  );

  it.each([
    { keyPattern: { project: 1, name: 1 }, status: 409 },
    { keyPattern: { _id: 1 }, status: 500 },
  ])(
    "answers $status to a duplicate key $keyPattern",
    async ({ keyPattern, status }) => {
      httpDoubles.testCases.insertOne.mockRejectedValue(
        duplicateKey(keyPattern)
      );

      const response = await context.request
        .post(URL)
        .set("user-token", userToken())
        .send(requestBody());

      expect(response.status).toBe(status);
    }
  );
});

describe("updating a Test Case", () => {
  it("replaces the content and marks when it changed", async () => {
    httpDoubles.testCases.findOneAndUpdate.mockResolvedValue(
      storedCase({ name: "Renamed", updatedAt: HTTP_TEST_TIME })
    );

    const response = await context.request
      .put(`${URL}/${CASE_ID}`)
      .set("user-token", userToken())
      .send(requestBody({ name: " Renamed ", description: "New" }));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      _id: CASE_ID,
      name: "Renamed",
      updatedAt: HTTP_TEST_TIME.toISOString(),
    });
    expect(
      httpDoubles.testCases.findOneAndUpdate
    ).toHaveBeenCalledExactlyOnceWith(
      { _id: CASE_ID, project: "project-http" },
      {
        $set: {
          ...requestBody({ name: "Renamed" }),
          description: "New",
          updatedAt: HTTP_TEST_TIME,
        },
      },
      { returnDocument: "after" }
    );
  });

  it.each([{ description: "" }, { description: undefined }])(
    "removes the description sent as $description",
    async ({ description }) => {
      httpDoubles.testCases.findOneAndUpdate.mockResolvedValue(storedCase());

      const response = await context.request
        .put(`${URL}/${CASE_ID}`)
        .set("user-token", userToken())
        .send(requestBody({ description }));

      const changes = httpDoubles.testCases.findOneAndUpdate.mock.calls[0][1];
      expect(response.status).toBe(200);
      expect(changes.$unset).toEqual({ description: "" });
      expect(changes.$set).not.toHaveProperty("description");
    }
  );

  it("answers 404 for a missing case", async () => {
    const response = await context.request
      .put(`${URL}/${CASE_ID}`)
      .set("user-token", userToken())
      .send(requestBody());

    expect(response.status).toBe(404);
  });

  it("rejects a case that does not fit with 400", async () => {
    const response = await context.request
      .put(`${URL}/${CASE_ID}`)
      .set("user-token", userToken())
      .send(requestBody({ inputs: {} }));

    expect(response.status).toBe(400);
    expect(httpDoubles.testCases.findOneAndUpdate).not.toHaveBeenCalled();
  });

  // read as no Checks, it would remove the stored ones
  it.each([
    { checks: { output: "result", kind: "produced" } },
    { checks: "produced" },
  ])("rejects checks sent as $checks with 400", async ({ checks }) => {
    httpDoubles.testCases.findOneAndUpdate.mockResolvedValue(storedCase());

    const response = await context.request
      .put(`${URL}/${CASE_ID}`)
      .set("user-token", userToken())
      .send(requestBody({ checks }));

    expect(response.status).toBe(400);
  });

  it("answers 409 when the name is taken", async () => {
    httpDoubles.testCases.findOneAndUpdate.mockRejectedValue(
      duplicateKey({ project: 1, name: 1 })
    );

    const response = await context.request
      .put(`${URL}/${CASE_ID}`)
      .set("user-token", userToken())
      .send(requestBody());

    expect(response.status).toBe(409);
  });
});

describe("saving a case with a file of a launch", () => {
  const source = `${S3_BASE_URL}/outputs/a.png`;
  const copy = `${S3_BASE_URL}/assets/copy.png`;

  beforeEach(async () => {
    const png = await sharp({
      create: { width: 1, height: 1, channels: 3, background: "red" },
    })
      .png()
      .toBuffer();
    httpDoubles.s3.load.mockResolvedValue(png);
    httpDoubles.s3.upload.mockResolvedValue(copy);
  });

  const body = () => requestBody({ inputs: { enabled: true, text: source } });

  it("stores the case with a Project Asset in place of the file", async () => {
    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send(body());

    expect(response.status).toBe(200);
    expect(response.body.inputs).toEqual({ enabled: true, text: copy });
    expect(httpDoubles.s3.load).toHaveBeenCalledExactlyOnceWith(
      "a.png",
      "outputs"
    );
    expect(httpDoubles.assets.insertOne).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ project: "project-http", url: copy })
    );
    expect(httpDoubles.testCases.insertOne.mock.calls[0][0].inputs).toEqual({
      enabled: true,
      text: copy,
    });
  });

  it("stores the Asset in place of the file on update", async () => {
    httpDoubles.testCases.findOne.mockResolvedValueOnce({ _id: CASE_ID });
    httpDoubles.testCases.findOneAndUpdate.mockResolvedValue(storedCase());

    const response = await context.request
      .put(`${URL}/${CASE_ID}`)
      .set("user-token", userToken())
      .send(body());

    const [, changes] = httpDoubles.testCases.findOneAndUpdate.mock.calls[0];
    expect(response.status).toBe(200);
    expect(changes.$set.inputs).toEqual({ enabled: true, text: copy });
  });

  it.each([
    { method: "post", path: URL, lookups: [{ _id: "another" }] },
    {
      method: "put",
      path: `${URL}/${CASE_ID}`,
      lookups: [{ _id: CASE_ID }, { _id: "another" }],
    },
  ] as const)(
    "copies no file on $method when the name is taken",
    async ({ method, path, lookups }) => {
      for (const found of lookups) {
        httpDoubles.testCases.findOne.mockResolvedValueOnce(found);
      }

      const response = await context.request[method](path)
        .set("user-token", userToken())
        .send(body());

      expect(response.status).toBe(409);
      expect(httpDoubles.s3.load).not.toHaveBeenCalled();
      expect(httpDoubles.assets.insertOne).not.toHaveBeenCalled();
    }
  );

  it.each([
    { method: "post", path: URL },
    { method: "put", path: `${URL}/${CASE_ID}` },
  ] as const)(
    "names the input of a file that is gone on $method",
    async ({ method, path }) => {
      // the case to update is there: files are read only for a stored one
      if (method === "put") {
        httpDoubles.testCases.findOne.mockResolvedValueOnce({ _id: CASE_ID });
      }
      httpDoubles.s3.load.mockRejectedValue(new Error("File not found"));

      const response = await context.request[method](path)
        .set("user-token", userToken())
        .send(body());

      expect(response.status).toBe(400);
      expect(response.text).toBe(
        'The file of input "text" is no longer stored: upload it again'
      );
      expectNoWrite();
    }
  );

  it.each([
    { kind: "a full Project", changes: {}, count: 50 },
    { kind: "a case that does not fit", changes: { name: "" }, count: 0 },
  ])("copies no file for $kind", async ({ changes, count }) => {
    httpDoubles.testCases.countDocuments.mockResolvedValue(count);

    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send({ ...body(), ...changes });

    expect(response.status).toBe(400);
    expect(httpDoubles.s3.load).not.toHaveBeenCalled();
    expect(httpDoubles.assets.insertOne).not.toHaveBeenCalled();
  });

  it("touches no storage for a case without files", async () => {
    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send(requestBody());

    expect(response.status).toBe(200);
    expect(httpDoubles.s3.load).not.toHaveBeenCalled();
    expect(httpDoubles.s3.upload).not.toHaveBeenCalled();
    expect(httpDoubles.assets.insertOne).not.toHaveBeenCalled();
  });

  // the case is looked up before any file is copied
  it("creates no Asset for a missing case", async () => {
    const response = await context.request
      .put(`${URL}/${CASE_ID}`)
      .set("user-token", userToken())
      .send(body());

    expect(response.status).toBe(404);
    expect(httpDoubles.assets.insertOne).not.toHaveBeenCalled();
  });
});

describe("deleting a Test Case", () => {
  it.each([{ deletedCount: 1 }, { deletedCount: 0 }])(
    "answers 204 when $deletedCount cases were deleted",
    async ({ deletedCount }) => {
      httpDoubles.testCases.deleteOne.mockResolvedValue({ deletedCount });

      const response = await context.request
        .delete(`${URL}/${CASE_ID}`)
        .set("user-token", userToken());

      expect(response.status).toBe(204);
      expect(httpDoubles.testCases.deleteOne).toHaveBeenCalledExactlyOnceWith({
        _id: CASE_ID,
        project: "project-http",
      });
    }
  );
});
