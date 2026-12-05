import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { of } from "rxjs";
import { ProjectCommentsComponent } from "src/app/project-comments/project-comments.component";
import { UI_DELAY } from "src/consts/ui";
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

async function setup(comments: object[] = []) {
  seedAuthorization(userPlain("owner"));
  configureAppTestingModule();
  TestBed.overrideProvider(ActivatedRoute, {
    useValue: { data: of({ project: projectA() }) },
  });
  const fixture = TestBed.createComponent(ProjectCommentsComponent);
  bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
  controller
    .expectOne((r) => r.method === "GET" && r.url === COMMENTS_URL)
    .flush(comments);
  await vi.advanceTimersByTimeAsync(UI_DELAY);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;

  return {
    fixture,
    controller,
    element,
    message: () => element.querySelector("textarea"),
    cards: () => element.querySelectorAll(".card").length,
    add: () => {
      element.querySelector<HTMLButtonElement>("form button").click();
      fixture.detectChanges();
    },
    /**
     * Checks no request is left. The end of the list may have come into view
     * and asked for the page after the last comment, which comes back empty.
     */
    verify: () => {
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
      Array.from(page.element.querySelectorAll(".card .created-by")).map((c) =>
        c.textContent.trim(),
      ),
    ).toEqual(["user_owner"]);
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
        .querySelector<HTMLButtonElement>(".card button.delete")
        .click();
      await render();
      return render;
    }

    const commentUrl = `${COMMENTS_URL}/comment_one`;

    it("deletes a comment after the confirmation", async () => {
      vi.useFakeTimers();
      const page = await setup([COMMENT]);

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
      const page = await setup([COMMENT]);

      const render = await clickDelete(page);
      dialogButton("Cancel").click();
      await render();

      page.controller.expectNone(commentUrl);
      expect(page.cards()).toBe(1);
      page.verify();
    });
  });
});
