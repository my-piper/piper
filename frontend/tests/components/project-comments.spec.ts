import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { of } from "rxjs";
import { ProjectCommentsComponent } from "src/app/project-comments/project-comments.component";
import { UI_DELAY } from "src/consts/ui";
import { MeManager } from "src/services/me.service";
import { projectA } from "../fixtures/models";
import { PROJECT_A_ID, userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { configureAppTestingModule } from "../helpers/editor";
import {
  dialogButton,
  markedInvalid,
  openDialog,
  popupRoot,
} from "../helpers/taiga";
import { bindRouteData } from "../helpers/component";

const COMMENTS_URL = `/api/projects/${PROJECT_A_ID}/comments`;

const COMMENT = {
  _id: "comment_one",
  project: PROJECT_A_ID,
  createdAt: "2026-01-02T00:00:00.000Z",
  createdBy: userPlain("owner"),
  message: "Looks good",
};

/** `loading` sees the page before the first comments arrive. */
async function setup(
  comments: object[] = [],
  loading: (element: HTMLElement) => void = () => undefined,
  user: "owner" | "admin" = "owner",
) {
  seedAuthorization(userPlain(user));
  configureAppTestingModule();
  TestBed.overrideProvider(ActivatedRoute, {
    useValue: { data: of({ project: projectA() }) },
  });
  // the app loads the user before the page: the first comment asks who it is
  TestBed.inject(MeManager);
  const fixture = TestBed.createComponent(ProjectCommentsComponent);
  bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain(user)));
  const element: HTMLElement = fixture.nativeElement;
  loading(element);
  controller
    .expectOne((r) => r.method === "GET" && r.url === COMMENTS_URL)
    .flush(comments);
  await vi.advanceTimersByTimeAsync(UI_DELAY);
  fixture.detectChanges();

  return {
    fixture,
    controller,
    element,
    message: () => element.querySelector("textarea"),
    cards: () => element.querySelectorAll(".comment").length,
    add: () => {
      element.querySelector<HTMLButtonElement>("form footer button").click();
      fixture.detectChanges();
    },
    /**
     * Ends the spec: checks no request is left. The end of the list may have
     * come into view and asked for the page after the last comment, which
     * comes back empty.
     */
    verify: () => {
      // a request for more the end of the list may still have on a timer
      // goes with the component
      fixture.destroy();
      controller
        .match((r) => r.url === COMMENTS_URL && r.params.has("cursor"))
        .forEach((r) => r.flush([]));
      controller.verify();
    },
  };
}

function type(textarea: HTMLTextAreaElement, value: string) {
  textarea.value = value;
  textarea.dispatchEvent(new Event("input"));
}

describe("ProjectCommentsComponent", () => {
  it("marks an empty message invalid and posts nothing", async () => {
    vi.useFakeTimers();
    const page = await setup();
    const before = markedInvalid(page.message());

    page.add();

    expect(before).toBe(false);
    expect(markedInvalid(page.message())).toBe(true);
    page.controller.expectNone((r) => r.method === "POST");
    page.verify();
  });

  it("posts the message, shows the comment and empties the field", async () => {
    vi.useFakeTimers();
    const page = await setup();
    type(page.message(), "Looks good");

    page.add();
    const request = page.controller.expectOne(
      (r) => r.method === "POST" && r.url === COMMENTS_URL,
    );
    const body = request.request.body;
    request.flush({
      _id: "comment_one",
      project: PROJECT_A_ID,
      createdAt: "2026-01-02T00:00:00.000Z",
      createdBy: userPlain("owner"),
      message: "Looks good",
    });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    expect(body).toEqual({ message: "Looks good" });
    expect(page.message().value).toBe("");
    expect(
      Array.from(page.element.querySelectorAll(".comment .created-by")).map(
        (c) => c.textContent.trim(),
      ),
    ).toEqual(["user_owner"]);
    page.verify();
  });

  it("shows who wrote a comment, how long ago, and the date on hover", async () => {
    vi.useFakeTimers();
    const page = await setup([COMMENT]);

    const when = page.element.querySelector<HTMLElement>(".comment time");

    expect(when.getAttribute("datetime")).toBe(COMMENT.createdAt);
    expect(when.title).toMatch(/2026/);
    expect(when.textContent.trim()).not.toBe("");
    expect(
      page.element.querySelector(".comment .message").textContent.trim(),
    ).toBe("Looks good");
    page.verify();
  });

  it("shows a loader while the first comments load", async () => {
    vi.useFakeTimers();
    let loader: Element | null = null;

    const page = await setup([COMMENT], (element) => {
      loader = element.querySelector("tui-loader.loading");
    });

    expect(loader).not.toBeNull();
    expect(page.element.querySelector("tui-loader.loading")).toBeNull();
    page.verify();
  });

  describe("deleting", () => {
    /** Clicks the card's Delete and renders the confirmation. */
    async function clickDelete(page: Awaited<ReturnType<typeof setup>>) {
      // the portal host for the dialog, only where a spec needs it
      const root = popupRoot();
      const render = async () => {
        page.fixture.detectChanges();
        root.detectChanges();
        await vi.advanceTimersByTimeAsync(0);
      };
      page.element
        .querySelector<HTMLButtonElement>(".comment button.delete")
        .click();
      await render();
      return render;
    }

    const commentUrl = `${COMMENTS_URL}/comment_one`;

    it("is hidden from everyone but admins, the author included", async () => {
      vi.useFakeTimers();

      const page = await setup([COMMENT]);

      expect(page.cards()).toBe(1);
      expect(page.element.querySelector(".comment button.delete")).toBeNull();
      page.verify();
    });

    it("deletes a comment after the confirmation", async () => {
      vi.useFakeTimers();
      const page = await setup([COMMENT], undefined, "admin");

      await clickDelete(page);
      page.controller.expectNone(commentUrl);
      const question = openDialog().textContent;
      dialogButton("Delete").click();
      const request = page.controller.expectOne(commentUrl);
      request.flush(null);
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      page.fixture.detectChanges();

      expect(question).toContain("Delete comment?");
      expect(request.request.method).toBe("DELETE");
      expect(page.cards()).toBe(0);
      page.verify();
    });

    it("keeps the comment when the deletion is cancelled", async () => {
      vi.useFakeTimers();
      const page = await setup([COMMENT], undefined, "admin");

      const render = await clickDelete(page);
      dialogButton("Cancel").click();
      await render();

      page.controller.expectNone(commentUrl);
      expect(page.cards()).toBe(1);
      page.verify();
    });
  });

  it("asks for a page of comments and for the next one after a full page", async () => {
    vi.useFakeTimers();
    const comments = Array.from({ length: 20 }, (_, i) => ({
      ...COMMENT,
      _id: `comment_${20 - i}`,
    }));
    const page = await setup(comments);

    page.fixture.componentInstance.loadMore();
    const next = page.controller.expectOne(
      (r) => r.url === COMMENTS_URL && r.params.has("cursor"),
    );
    next.flush([{ ...COMMENT, _id: "comment_0" }]);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    expect(next.request.params.get("cursor")).toBe("comment_1");
    expect(String(next.request.params.get("limit"))).toBe("20");
    expect(page.cards()).toBe(21);
    expect(page.fixture.componentInstance.canLoadMore()).toBe(false);
    page.verify();
  });
});
