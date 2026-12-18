import {
  HttpTestingController,
  TestRequest,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import {
  PAGE_SIZE,
  PipelineMessagesComponent,
} from "src/app/pipeline-messages/pipeline-messages.component";
import { PipelineMessagesFilter } from "src/models/pipeline-message";
import { UI_DELAY } from "src/consts/ui";
import {
  LAUNCH_ID,
  PROJECT_A_ID,
  pipelineMessagePlain,
  userPlain,
} from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule } from "../helpers/editor";

/** A message with its own text and cursor. */
function message(text: string, cursor = `cursor_${text}`) {
  return { ...pipelineMessagePlain(), message: text, cursor };
}

/** A full page of messages, the last one with `cursor`. */
function fullPage(cursor: string) {
  return Array.from({ length: PAGE_SIZE }, (_, i) =>
    message(`${cursor}_${i}`, i === PAGE_SIZE - 1 ? cursor : undefined),
  );
}

/** The messages of a Launch, before the first page is answered. */
function mount() {
  seedAuthorization(userPlain("owner"));
  configureAppTestingModule();
  const fixture = TestBed.createComponent(PipelineMessagesComponent);
  fixture.componentRef.setInput(
    "filter",
    new PipelineMessagesFilter({ launch: LAUNCH_ID }),
  );
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
  const element: HTMLElement = fixture.nativeElement;
  const find = (testid: string) =>
    element.querySelector(`[data-testid=${testid}]`);
  return { fixture, controller, element, find };
}

/**
 * GET /api/pipeline-messages pages a Launch's or Project's messages
 * (backend/api/messages): `limit` and the opaque `cursor` of the last
 * message, and a page shorter than `limit` is the last one (ADR 0028).
 */
async function setup(
  messages: object[] = [message("first"), message("second")],
) {
  const { fixture, controller, element, find } = mount();
  const expectList = () =>
    controller.expectOne(
      (r) => r.method === "GET" && r.url === "/api/pipeline-messages",
    );
  const answer = async (list: TestRequest, page: object[]) => {
    list.flush(page);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
  };
  const first = expectList();
  await answer(first, messages);
  const texts = () =>
    Array.from(element.querySelectorAll(":scope > div:not([data-testid])")).map(
      (div) => div.querySelector(":scope > div").textContent.trim(),
    );
  return {
    fixture,
    controller,
    element,
    first,
    expectList,
    answer,
    texts,
    find,
  };
}

describe("PipelineMessagesComponent", () => {
  it("lists the launch's messages, asking for a page of its size", async () => {
    vi.useFakeTimers();
    const page = await setup();

    expect(page.first.request.params.get("launch")).toBe(LAUNCH_ID);
    expect(page.first.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(page.first.request.params.has("cursor")).toBe(false);
    expect(page.texts()).toEqual(["first", "second"]);
    page.controller.verify();
  });

  it("asks for the next page after the last message's cursor", async () => {
    vi.useFakeTimers();
    const page = await setup(fullPage("cursor_a"));

    page.fixture.componentInstance.pager.loadMore();
    const next = page.expectList();
    await page.answer(next, [message("older")]);

    expect(next.request.params.get("launch")).toBe(LAUNCH_ID);
    expect(next.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(next.request.params.get("cursor")).toBe("cursor_a");
    expect(page.texts().length).toBe(PAGE_SIZE + 1);
    expect(page.texts().at(-1)).toBe("older");
    page.controller.verify();
  });

  it("offers a further page after a full one, none after a short one", async () => {
    vi.useFakeTimers();
    const page = await setup(fullPage("cursor_a"));
    const offeredAfterFull = !!page.find("load-more");

    page.fixture.componentInstance.pager.loadMore();
    await page.answer(page.expectList(), [message("older")]);

    expect(offeredAfterFull).toBe(true);
    expect(page.find("load-more")).toBeNull();
    page.controller.verify();
  });

  it("reads the messages from the start for a new filter", async () => {
    vi.useFakeTimers();
    const page = await setup(fullPage("cursor_a"));

    page.fixture.componentRef.setInput(
      "filter",
      new PipelineMessagesFilter({ project: PROJECT_A_ID }),
    );
    page.fixture.detectChanges();
    const reload = page.expectList();
    await page.answer(reload, [message("of the project")]);

    expect(reload.request.params.get("project")).toBe(PROJECT_A_ID);
    expect(reload.request.params.has("launch")).toBe(false);
    expect(reload.request.params.has("cursor")).toBe(false);
    expect(page.texts()).toEqual(["of the project"]);
    page.controller.verify();
  });

  it("says when there are no messages", async () => {
    vi.useFakeTimers();
    const page = await setup([]);

    expect(page.find("messages-empty")).not.toBeNull();
    expect(page.find("load-more")).toBeNull();
    page.controller.verify();
  });

  it("says loading while the first page is read", async () => {
    vi.useFakeTimers();
    const { controller, find } = mount();

    const loading = !!find("messages-loading");
    const empty = !!find("messages-empty");
    controller.expectOne((r) => r.url === "/api/pipeline-messages").flush([]);

    expect(loading).toBe(true);
    expect(empty).toBe(false);
    controller.verify();
  });

  it("says the messages could not be loaded, not that there are none", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 500");
    const { fixture, controller, find } = mount();

    controller
      .expectOne((r) => r.url === "/api/pipeline-messages")
      .flush(
        { message: "ClickHouse down" },
        { status: 500, statusText: "Error" },
      );
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();

    expect(find("messages-failed")).not.toBeNull();
    expect(find("messages-empty")).toBeNull();
    controller.verify();
  });
});
