import { HttpTestingController } from "@angular/common/http/testing";
import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { of } from "rxjs";
import { vi } from "vitest";
import { PlayViaApiComponent } from "src/app/play-via-api/play-via-api.component";
import { UI_DELAY } from "src/consts/ui";
import { Deploy } from "src/models/deploy";
import { toInstance } from "src/utils/models";
import { smallGraphPipeline, userPlain } from "../fixtures/plain";
import { TEST_BASE_URL } from "../fixtures/runtime-config";
import { seedAuthorization } from "../helpers/config";
import { configureAppTestingModule, finish } from "../helpers/editor";

/** POST /api/me/api-token/generate answers with a new Authorization. */
const GENERATE_URL = "/api/me/api-token/generate";

function setup(prefix = "") {
  seedAuthorization(userPlain("owner"));
  const deploy = toInstance(
    {
      _id: "demo",
      prefix,
      slug: "demo",
      pipeline: smallGraphPipeline(),
      launchRequest: { inputs: { topic: "Cats" } },
    },
    Deploy,
  );
  configureAppTestingModule();
  TestBed.overrideProvider(ActivatedRoute, {
    useValue: { data: of({ deploy }) },
  });
  const fixture = TestBed.createComponent(PlayViaApiComponent);
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
  const element: HTMLElement = fixture.nativeElement;
  const generate = () =>
    Array.from(element.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Generate API key"),
    );
  const snippets = (selector: string) =>
    Array.from(element.querySelectorAll(`${selector} pre`)).map(
      (pre) => pre.textContent,
    );
  return { fixture, controller, element, generate, snippets };
}

describe("PlayViaApiComponent", () => {
  it("generates an API token after confirmation and shows it", fakeAsync(() => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const page = setup();

    page.generate().click();
    page.controller
      .expectOne(GENERATE_URL)
      .flush({ token: "api-token-1", user: userPlain("owner") });
    tick(UI_DELAY);
    page.fixture.detectChanges();

    expect(page.element.querySelector("textarea").value).toBe("api-token-1");
    expect(page.generate()).toBeUndefined();
    page.controller.verify();
    finish();
  }));

  it("keeps the current token when the confirmation is declined", fakeAsync(() => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const page = setup();

    page.generate().click();

    page.controller.expectNone(GENERATE_URL);
    expect(page.generate()).toBeDefined();
    page.controller.verify();
    finish();
  }));

  it("shows the Deploy's MCP URL and client snippets with a token placeholder", fakeAsync(() => {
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
    expect(page.element.querySelector(".generate-link")).not.toBeNull();
    finish();
  }));

  it("shows /mcp for all of the user's own Deploys", fakeAsync(() => {
    const page = setup();

    const [url, command] = page.snippets(".all-mcp");
    const [deployUrl] = page.snippets(".deploy-mcp");

    expect(url).toBe(`${TEST_BASE_URL}/mcp`);
    expect(command).toContain(`http piper ${TEST_BASE_URL}/mcp --header`);
    expect(deployUrl).toBe(`${TEST_BASE_URL}/mcp/demo`);
    finish();
  }));

  it("fills the generated token into the MCP snippets", fakeAsync(() => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const page = setup();

    page.element.querySelector<HTMLButtonElement>(".generate-link").click();
    page.controller
      .expectOne(GENERATE_URL)
      .flush({ token: "api-token-1", user: userPlain("owner") });
    tick(UI_DELAY);
    page.fixture.detectChanges();

    const [, command] = page.snippets(".deploy-mcp");
    const [, allCommand] = page.snippets(".all-mcp");
    expect(command).toContain('"Authorization: Bearer api-token-1"');
    expect(allCommand).toContain('"Authorization: Bearer api-token-1"');
    expect(page.element.querySelector(".generate-link")).toBeNull();
    page.controller.verify();
    finish();
  }));
});
