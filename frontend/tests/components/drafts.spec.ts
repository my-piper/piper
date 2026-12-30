import {
  HttpTestingController,
  TestRequest,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { DraftsComponent, PAGE_SIZE } from "src/app/drafts/drafts.component";
import { UI_DELAY } from "src/consts/ui";
import { PROJECT_A_ID, userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule } from "../helpers/editor";

/** A Draft row of GET /api/projects/drafts: its `_id` is its address. */
function draftPlain(slug: string) {
  return {
    _id: `user_owner/${slug}`,
    prefix: "user_owner",
    slug,
    whatIsChanged: "Shorter summaries",
    draftedBy: { _id: "user_owner", name: "Olga Owner" },
    draftedAt: "2026-06-02T00:00:00.000Z",
    project: { _id: PROJECT_A_ID, title: "Project A" },
  };
}

/** A full page of Drafts, the last one `last`. */
function fullPage(last: string) {
  return Array.from({ length: PAGE_SIZE }, (_, i) =>
    draftPlain(i === PAGE_SIZE - 1 ? last : `${last}-${i}`),
  );
}

/**
 * GET /api/projects/drafts lists every Project's Drafts (backend
 * api/projects/drafts): `limit` and `cursor`, the `_id` of the last Draft,
 * page them, and a page shorter than `limit` is the last one (ADR 0028).
 */
async function setup() {
  seedAuthorization(userPlain("admin"));
  configureAppTestingModule([{ path: "drafts", children: [] }]);
  const fixture = TestBed.createComponent(DraftsComponent);
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain("admin")));
  const element: HTMLElement = fixture.nativeElement;
  const expectList = () =>
    controller.expectOne(
      (r) => r.method === "GET" && r.url === "/api/projects/drafts",
    );
  const render = async () => {
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
  };
  const answer = async (list: TestRequest, page: object[]) => {
    list.flush(page);
    await render();
  };
  // the address column of each row
  const addresses = () =>
    Array.from(element.querySelectorAll("tbody tr td code")).map((code) =>
      code.textContent.trim(),
    );
  const find = (selector: string) => element.querySelector(selector);
  return {
    fixture,
    controller,
    first: expectList(),
    expectList,
    render,
    answer,
    addresses,
    find,
    loadMore: () => find("[data-testid=load-more]"),
    text: () => element.textContent,
  };
}

describe("DraftsComponent", () => {
  it("lists the Drafts with their Project and author", async () => {
    vi.useFakeTimers();
    const page = await setup();

    await page.answer(page.first, [draftPlain("summarizer")]);

    expect(page.addresses()).toEqual(["user_owner/summarizer"]);
    expect(page.text()).toContain("Project A");
    expect(page.text()).toContain("Olga Owner");
    page.controller.verify();
  });

  it("shows each Draft's tests, linked to its project's Tests tab", async () => {
    vi.useFakeTimers();
    const page = await setup();

    await page.answer(page.first, [
      {
        ...draftPlain("summarizer"),
        tests: {
          status: "failed",
          reason: "1 test case failed",
          passed: 1,
          total: 2,
        },
      },
      draftPlain("untested"),
    ]);
    const element: HTMLElement = page.fixture.nativeElement;
    const links = Array.from(
      element.querySelectorAll<HTMLAnchorElement>(
        "[data-testid=draft-tests-link]",
      ),
    );

    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      `/projects/${PROJECT_A_ID}/tests?draft=user_owner%2Fsummarizer`,
    ]);
    expect(links[0].textContent).toContain("Failed");
    expect(links[0].textContent).toContain("1 test case failed");
    page.controller.verify();
  });

  it("asks for a page of its size, the next one after the last Draft's `_id`", async () => {
    vi.useFakeTimers();
    const page = await setup();
    await page.answer(page.first, fullPage("last"));

    page.fixture.componentInstance.pager.loadMore();
    const next = page.expectList();
    await page.answer(next, [draftPlain("older")]);

    expect(page.first.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(page.first.request.params.has("cursor")).toBe(false);
    expect(next.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(next.request.params.get("cursor")).toBe("user_owner/last");
    expect(page.addresses().length).toBe(PAGE_SIZE + 1);
    expect(page.addresses().at(-1)).toBe("user_owner/older");
    page.controller.verify();
  });

  it("offers no further page after one shorter than its size", async () => {
    vi.useFakeTimers();
    const page = await setup();
    await page.answer(page.first, fullPage("last"));
    const offeredAfterFull = !!page.loadMore();

    page.fixture.componentInstance.pager.loadMore();
    await page.answer(page.expectList(), [draftPlain("older")]);

    expect(offeredAfterFull).toBe(true);
    expect(page.loadMore()).toBeNull();
    page.controller.verify();
  });

  it("offers no further page after a first one shorter than its size", async () => {
    vi.useFakeTimers();
    const page = await setup();

    await page.answer(page.first, [draftPlain("summarizer")]);

    expect(page.loadMore()).toBeNull();
    page.controller.verify();
  });

  it("says when no Draft awaits publish", async () => {
    vi.useFakeTimers();
    const page = await setup();

    await page.answer(page.first, []);

    expect(page.text()).toContain("No drafts await publish");
    expect(page.find("[data-testid=drafts-failed]")).toBeNull();
    expect(page.loadMore()).toBeNull();
  });

  it("says when the Drafts could not be loaded", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 500");
    const page = await setup();

    page.first.flush(
      { message: "Mongo down" },
      { status: 500, statusText: "Error" },
    );
    await page.render();

    expect(page.find("[data-testid=drafts-failed]")).not.toBeNull();
    expect(page.text()).not.toContain("No drafts await publish");
  });
});
