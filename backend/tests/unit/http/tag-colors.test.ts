import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  context = await createHttpApp([() => import("api/projects/tags/tag-colors")]);
});

describe("tag colours", () => {
  it("lists the colours of the tags the user may see", async () => {
    httpDoubles.projects.distinct.mockResolvedValue(["video", "image"]);
    httpDoubles.tagColorsCursor.toArray.mockResolvedValue([
      { _id: "video", color: "teal" },
    ]);

    const response = await context.request
      .get("/api/projects/tags/colors")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([{ tag: "video", color: "teal" }]);
    expect(httpDoubles.tagColors.find).toHaveBeenCalledWith({
      _id: { $in: ["image", "video"] },
    });
  });

  it("asks for no colours when the user sees no tags", async () => {
    const response = await context.request
      .get("/api/projects/tags/colors")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
    expect(httpDoubles.tagColors.find).not.toHaveBeenCalled();
  });

  it("drops a stored colour that is not in the palette", async () => {
    httpDoubles.projects.distinct.mockResolvedValue(["video"]);
    httpDoubles.tagColorsCursor.toArray.mockResolvedValue([
      { _id: "video", color: "#ff0000" },
    ]);

    const response = await context.request
      .get("/api/projects/tags/colors")
      .set("user-token", userToken("owner-user"));

    expect(response.body).toEqual([]);
  });

  it("lets an editor set the colour of a tag they see", async () => {
    httpDoubles.projects.distinct.mockResolvedValue(["video"]);

    const response = await context.request
      .put("/api/projects/tags/colors")
      .set("user-token", userToken("editor-user"))
      .send({ tag: "video", color: "blue" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ tag: "video", color: "blue" });
    expect(httpDoubles.tagColors.updateOne).toHaveBeenCalledWith(
      { _id: "video" },
      { $set: { color: "blue" } },
      { upsert: true }
    );
  });

  it("keeps the colours of tags only Archived Projects have (ADR 0042)", async () => {
    httpDoubles.projects.distinct.mockResolvedValue(["video"]);

    const listed = await context.request
      .get("/api/projects/tags/colors")
      .set("user-token", userToken("owner-user"));
    const set = await context.request
      .put("/api/projects/tags/colors")
      .set("user-token", userToken("editor-user"))
      .send({ tag: "video", color: "blue" });

    expect(listed.status).toBe(200);
    expect(set.status).toBe(200);
    const filters = httpDoubles.projects.distinct.mock.calls.map(
      ([, filter]) => filter as object
    );
    expect(filters).toHaveLength(2);
    filters.forEach((filter) => expect(filter).not.toHaveProperty("archive"));
  });

  it("gives a tag back its automatic colour", async () => {
    httpDoubles.projects.distinct.mockResolvedValue(["video"]);

    const response = await context.request
      .put("/api/projects/tags/colors")
      .set("user-token", userToken("admin-user"))
      .send({ tag: "video", color: null });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ tag: "video", color: null });
    expect(httpDoubles.tagColors.deleteOne).toHaveBeenCalledWith({
      _id: "video",
    });
  });

  it.each([
    {
      name: "a user without the editor role",
      user: "owner-user",
      body: { tag: "video", color: "blue" },
      status: 400,
    },
    {
      name: "a colour outside the palette",
      user: "editor-user",
      body: { tag: "video", color: "#ff0000" },
      status: 400,
    },
    {
      name: "a tag the editor does not see",
      user: "editor-user",
      body: { tag: "secret", color: "blue" },
      status: 400,
    },
    {
      name: "an empty tag",
      user: "editor-user",
      body: { tag: "", color: "blue" },
      status: 400,
    },
  ])("refuses $name", async ({ user, body, status }) => {
    httpDoubles.projects.distinct.mockResolvedValue(["video"]);

    const response = await context.request
      .put("/api/projects/tags/colors")
      .set("user-token", userToken(user))
      .send(body);

    expect(response.status).toBe(status);
    expect(httpDoubles.tagColors.updateOne).not.toHaveBeenCalled();
  });
});
