import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { of } from "rxjs";
import { PlayViaApiComponent } from "src/app/play-via-api/play-via-api.component";
import { UI_DELAY } from "src/consts/ui";
import { Deploy } from "src/models/deploy";
import { toInstance } from "src/utils/models";
import { smallGraphPipeline, userPlain } from "../fixtures/plain";
import { TEST_BASE_URL } from "../fixtures/runtime-config";
import { seedAuthorization } from "../helpers/config";
import { configureAppTestingModule } from "../helpers/editor";
import { bindRouteData } from "../helpers/component";

/** POST /api/me/api-tokens answers with the new token's record and secret. */
const CREATE_URL = "/api/me/api-tokens";

function created(token = "pip_t1_secret") {
  return {
    _id: "t1",
    name: "API · demo",
    hint: "pip_t1_",
    createdAt: "2026-01-02T00:00:00.000Z",
    expiresAt: "2027-01-02T00:00:00.000Z",
    token,
  };
}

function setup(prefix = "", changes: object = {}) {
  seedAuthorization(userPlain("owner"));
  const deploy = toInstance(
    {
      _id: "demo",
      prefix,
      slug: "demo",
      pipeline: smallGraphPipeline(),
      launchRequest: { inputs: { topic: "Cats" } },
      ...changes,
    },
    Deploy,
  );
  configureAppTestingModule();
  TestBed.overrideProvider(ActivatedRoute, {
    useValue: { data: of({ deploy }) },
  });
  const fixture = TestBed.createComponent(PlayViaApiComponent);
  bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
  const element: HTMLElement = fixture.nativeElement;
  const create = () =>
    element.querySelector<HTMLButtonElement>("button.create-token");
  const snippets = (selector: string) =>
    Array.from(element.querySelectorAll(`${selector} pre`)).map(
      (pre) => pre.textContent,
    );
  return { fixture, controller, element, create, snippets };
}

describe("PlayViaApiComponent", () => {
  it("creates a named token without revoking others and shows it once", async () => {
    vi.useFakeTimers();
    const page = setup();

    page.create().click();
    const request = page.controller.expectOne(CREATE_URL);
    request.flush(created());
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    expect(request.request.method).toBe("POST");
    expect(request.request.body.name).toBe("API · demo");
    expect(new Date(request.request.body.expiresAt).getTime()).toBeGreaterThan(
      Date.now() + 364 * 86_400_000,
    );
    expect(page.element.querySelector("textarea").value).toBe("pip_t1_secret");
    expect(page.create()).toBeNull();
    page.controller.verify();
  });

  for (const { deploy, shown } of [
    {
      deploy: { whatIsChanged: "Summaries are shorter\nand in English" },
      shown: "Summaries are shorter\nand in English",
    },
    { deploy: {}, shown: "—" },
  ]) {
    it(`shows what the Deploy changed: «${shown}»`, async () => {
      vi.useFakeTimers();
      const page = setup("", deploy);

      const text = page.element.querySelector(".what-is-changed p").textContent;

      expect(text).toBe(shown);
    });
  }

  for (const { strictInputs, shown } of [
    { strictInputs: true, shown: "" },
    { strictInputs: undefined, shown: "Dogs" },
  ]) {
    it(`shows «${shown}» as a required input's default when strictInputs is ${strictInputs}`, async () => {
      vi.useFakeTimers();
      const pipeline = smallGraphPipeline() as {
        inputs: Record<string, object>;
      };
      Object.assign(pipeline.inputs["topic"], { default: "Dogs" });
      const page = setup("", { pipeline, strictInputs });

      const cell = page.element.querySelector("td.default");

      expect(cell.textContent.trim()).toBe(shown);
      expect(page.snippets(".call")[0]).toContain('"topic": "Cats"');
    });
  }

  it("links to the API tokens page", async () => {
    vi.useFakeTimers();
    const page = setup();

    const link =
      page.element.querySelector<HTMLAnchorElement>(".manage-tokens");

    expect(link.getAttribute("href")).toBe("/api-tokens");
  });

  it("shows the Deploy's MCP URL and client snippets with a token placeholder", async () => {
    vi.useFakeTimers();
    const page = setup("team");

    const [url, command, config] = page.snippets(".deploy-mcp");

    expect(url).toBe(`${TEST_BASE_URL}/mcp/team/demo`);
    expect(command).toBe(
      `claude mcp add --transport http demo ${TEST_BASE_URL}/mcp/team/demo --header "Authorization: Bearer <token>"`,
    );
    expect(JSON.parse(config)).toEqual({
      mcpServers: {
        demo: {
          type: "http",
          url: `${TEST_BASE_URL}/mcp/team/demo`,
          headers: { Authorization: "Bearer <token>" },
        },
      },
    });
    expect(page.element.querySelector(".create-token-link")).not.toBeNull();
  });

  it("shows /mcp for all of the user's own Deploys", async () => {
    vi.useFakeTimers();
    const page = setup();

    const [url, command] = page.snippets(".all-mcp");
    const [deployUrl] = page.snippets(".deploy-mcp");

    expect(url).toBe(`${TEST_BASE_URL}/mcp`);
    expect(command).toContain(`http piper ${TEST_BASE_URL}/mcp --header`);
    expect(deployUrl).toBe(`${TEST_BASE_URL}/mcp/demo`);
  });

  it("fills the created token into the MCP snippets", async () => {
    vi.useFakeTimers();
    const page = setup();

    page.element.querySelector<HTMLButtonElement>(".create-token-link").click();
    page.controller.expectOne(CREATE_URL).flush(created("api-token-1"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    const [, command] = page.snippets(".deploy-mcp");
    const [, allCommand] = page.snippets(".all-mcp");
    expect(command).toContain('"Authorization: Bearer api-token-1"');
    expect(allCommand).toContain('"Authorization: Bearer api-token-1"');
    expect(page.element.querySelector(".create-token-link")).toBeNull();
    page.controller.verify();
  });

  it("shows the launch and state calls with copy buttons and a token placeholder", async () => {
    vi.useFakeTimers();
    const page = setup("team");

    const [call] = page.snippets(".call");
    const [check] = page.snippets(".check");
    const copies = page.element.querySelectorAll(".calls button");

    expect(call).toBe(
      [
        `curl --location --request POST '${TEST_BASE_URL}/api/team/demo/launch' \\`,
        `--header 'content-type: application/json' \\`,
        `--header 'api-token: [YOUR_API_KEY_HERE]' \\`,
        `--data '${JSON.stringify({ inputs: { topic: "Cats" } }, null, 2)}'`,
      ].join("\n"),
    );
    expect(check).toBe(
      [
        `curl --location --request GET '${TEST_BASE_URL}/api/launches/[LAUNCH_ID]/state' \\`,
        `--header 'api-token: [YOUR_API_KEY_HERE]'`,
      ].join("\n"),
    );
    expect(Array.from(copies).map((b) => b.getAttribute("aria-label"))).toEqual(
      ["Copy the launch command", "Copy the state command"],
    );
  });

  it("shows a placeholder for a required input without a value that callers must send", async () => {
    vi.useFakeTimers();
    const page = setup("", { strictInputs: true, launchRequest: {} });

    const [call] = page.snippets(".call");

    expect(call).toContain('"topic": "<topic>"');
  });

  it("fills the created token into the calls", async () => {
    vi.useFakeTimers();
    const page = setup();

    page.create().click();
    page.controller.expectOne(CREATE_URL).flush(created("api-token-1"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    const [call] = page.snippets(".call");
    const [check] = page.snippets(".check");
    expect(call).toContain("--header 'api-token: api-token-1'");
    expect(check).toContain("--header 'api-token: api-token-1'");
    page.controller.verify();
  });

  it("lists the parameters in one table, with defaults and allowed values", async () => {
    vi.useFakeTimers();
    const page = setup("", {
      pipeline: {
        ...smallGraphPipeline(),
        inputs: {
          topic: { order: 1, title: "Topic", type: "string", required: true },
          style: {
            order: 2,
            title: "Style",
            type: "string",
            default: "plain",
            enum: ["plain|Plain text", "rich"],
          },
          draft: { order: 3, title: "Draft", type: "boolean", default: false },
        },
      },
    });

    const text = (node: Element) =>
      node.textContent.replace(/\s+/g, " ").trim();
    const rows = Array.from(
      page.element.querySelectorAll(".parameters tbody tr"),
    ).map((tr) => Array.from(tr.querySelectorAll("td")).map(text));
    const values = Array.from(
      page.element.querySelectorAll(".parameters .values li"),
    ).map((li) =>
      Array.from(li.querySelectorAll("code, .value-label")).map(text),
    );

    expect(rows).toEqual([
      ["topic*required", "Topic", "string", "", ""],
      ["style", "Style", "string", "plain", expect.any(String)],
      ["draft", "Draft", "boolean", "false", ""],
    ]);
    expect(values).toEqual([["plain", "Plain text"], ["rich"]]);
  });
});
