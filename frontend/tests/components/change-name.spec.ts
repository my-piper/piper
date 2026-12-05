import { HttpRequest, provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { provideTaiga } from "@taiga-ui/core";
import { ChangeNameComponent } from "src/app/change-name/change-name.component";
import { UI_DELAY } from "src/consts/ui";
import { Languages } from "src/enums/languages";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { provideValidationErrors } from "src/providers/validation-errors";
import { userPlain } from "../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../helpers/config";
import { provideSocketDouble } from "../helpers/socket";
import { expectConsoleError } from "../helpers/console";
import {
  fieldError,
  markedInvalid,
  openDialog,
  popupRoot,
} from "../helpers/taiga";

/** The rename; a seeded sign-in also reloads the user with `GET /api/me`. */
function isPatch(r: HttpRequest<unknown>) {
  return r.method === "PATCH" && r.url.endsWith("/me");
}

async function render(name = "Old Name") {
  seedAuthorization({ ...userPlain(), name });
  await TestBed.configureTestingModule({
    imports: [ChangeNameComponent],
    providers: [
      provideTaiga(),
      provideRouter([]),
      provideTestConfig(),
      provideValidationErrors(),
      provideSocketDouble(),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: CURRENT_LANGUAGE, useValue: Languages.en },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(ChangeNameComponent);
  const changed = vi.fn();
  fixture.componentInstance.changed.subscribe(changed);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;

  return {
    fixture,
    changed,
    input: element.querySelector("input"),
    error: element.querySelector("tui-error"),
    button: element.querySelector<HTMLButtonElement>("button[type=submit]"),
    controller: TestBed.inject(HttpTestingController),
    type(value: string) {
      this.input.value = value;
      this.input.dispatchEvent(new Event("input"));
      fixture.detectChanges();
    },
    blur() {
      this.input.dispatchEvent(new Event("blur"));
      fixture.detectChanges();
    },
    submit() {
      element.querySelector("form").dispatchEvent(new Event("submit"));
      fixture.detectChanges();
    },
  };
}

describe("ChangeNameComponent", () => {
  it("starts from the current name with no errors", async () => {
    const page = await render("Old Name");

    expect(page.input.value).toBe("Old Name");
    expect(fieldError(page.error)).toBe("");
    expect(markedInvalid(page.input)).toBe(false);
  });

  it("shows an error once an invalid field is left", async () => {
    const page = await render();
    page.type("");
    const beforeBlur = fieldError(page.error);

    page.blur();

    expect(beforeBlur).toBe("");
    expect(fieldError(page.error)).toBe("This field is required.");
    expect(markedInvalid(page.input)).toBe(true);
  });

  it("does not send a name of only spaces", async () => {
    const page = await render();
    page.type("   ");

    page.submit();

    expect(fieldError(page.error)).toBe("This field is required.");
    expect(markedInvalid(page.input)).toBe(true);
    page.controller.expectNone(isPatch);
  });

  it("does not send a name with control characters", async () => {
    const page = await render();
    page.type("bad\u0007name");

    page.submit();

    expect(fieldError(page.error)).toBe(
      "A name cannot contain control characters.",
    );
    page.controller.expectNone(isPatch);
  });

  it("does not send a name longer than the schema allows", async () => {
    const page = await render();
    page.type("a".repeat(65));

    page.submit();

    expect(fieldError(page.error)).toBe("Max length 64 characters.");
    page.controller.expectNone(isPatch);
  });

  it("clears the error once the name is fixed", async () => {
    const page = await render();
    page.type("");
    page.submit();

    page.type("Fixed");

    expect(fieldError(page.error)).toBe("");
    expect(markedInvalid(page.input)).toBe(false);
  });

  it("sends the name trimmed and reports it changed", async () => {
    vi.useFakeTimers();
    const page = await render();
    page.type("  New Name  ");

    page.submit();
    const saving = page.button.disabled;
    const request = page.controller.expectOne(isPatch);
    request.flush({ _id: "owner", name: "New Name" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    expect(request.request.method).toBe("PATCH");
    expect(request.request.body).toEqual({ name: "New Name" });
    expect(saving).toBe(true);
    expect(page.button.disabled).toBe(false);
    expect(page.changed).toHaveBeenCalledTimes(1);
  });

  it("shows a failed save and stays open", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 500");
    const page = await render();
    // the failed save opens the error dialog, which needs a tui-root
    const root = popupRoot();
    page.type("New Name");

    page.submit();
    page.controller
      .expectOne(isPatch)
      .flush({ message: "boom" }, { status: 500, statusText: "Error" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();
    root.detectChanges();

    expect(openDialog()).not.toBeNull();
    expect(page.button.disabled).toBe(false);
    expect(page.changed).not.toHaveBeenCalled();
  });

  it("stays quiet when the session expired", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 401");
    const page = await render();
    const root = popupRoot();
    const navigate = vi
      .spyOn(TestBed.inject(Router), "navigateByUrl")
      .mockResolvedValue(true);
    page.type("New Name");

    page.submit();
    page.controller
      .expectOne(isPatch)
      .flush(null, { status: 401, statusText: "Unauthorized" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();
    root.detectChanges();

    expect(navigate).toHaveBeenCalled();
    expect(openDialog()).toBeNull();
    expect(page.button.disabled).toBe(false);
    expect(page.changed).not.toHaveBeenCalled();
  });
});
