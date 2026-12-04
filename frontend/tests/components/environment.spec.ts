import { provideHttpClient, withXhr } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import {
  ComponentFixture,
  fakeAsync,
  TestBed,
  tick,
} from "@angular/core/testing";
import { ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, provideRouter } from "@angular/router";
import { of } from "rxjs";
import { EnvironmentComponent } from "src/app/environment/environment.component";
import { Environment } from "src/models/environment";
import { UI_DELAY } from "src/consts/ui";
import { Languages } from "src/enums/languages";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { provideTaiga, TuiRoot } from "@taiga-ui/core";
import { TaigaFormsModule } from "src/app/taiga-forms.module";
import { SharedModule } from "src/app/shared.module";
import { ErrorDialogComponent } from "src/app/error-dialog/error-dialog.component";
import { toInstance } from "src/utils/models";
import { userPlain, UserKind } from "../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { finish } from "../helpers/editor";
import { provideSocketDouble } from "../helpers/socket";
import {
  dialogButton,
  expectNativeSelectReadOnly,
  openDialog,
  popupRoot,
  selectByLabel,
  selectedLabel,
} from "../helpers/taiga";
import { useZonelessChangeDetection } from "../helpers/zoneless";

/**
 * Wire contracts (backend/api/environment), for the one Global Environment:
 * - GET /api/environment (anyone signed in) → `{ variables, visible }`,
 *   Secret Variables masked as `[encrypted]`, Visible Variables (named in
 *   `visible`) in clear;
 * - PUT /api/environment (admin) `{ variables, visible }` merges into it; a
 *   Secret Variable made visible without a value is dropped;
 * - DELETE /api/environment/:key (admin) removes one variable;
 * - POST /api/environment/:key/rename `{ name }` (admin) renames one.
 */
const ENVIRONMENT_URL = "/api/environment";

describe("EnvironmentComponent", () => {
  useZonelessChangeDetection();

  let fixture: ComponentFixture<EnvironmentComponent>;
  let controller: HttpTestingController;
  let element: HTMLElement;

  function setup(
    variables: object = {
      OPENAI_KEY: "[encrypted]",
      RETRIES: 3,
      DEBUG: true,
    },
    visible: string[] = [],
    user: UserKind = "admin",
  ) {
    const admin = user === "admin";
    if (admin) {
      expectNativeSelectReadOnly();
    }
    seedAuthorization(userPlain(user));
    TestBed.configureTestingModule({
      errorOnUnknownProperties: false,
      declarations: [EnvironmentComponent],
      imports: [
        ReactiveFormsModule,
        SharedModule,
        TaigaFormsModule,
        ErrorDialogComponent,
      ],
      providers: [
        provideTaiga(),
        provideTestConfig(),
        provideRouter([]),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        provideSocketDouble(),
        { provide: CURRENT_LANGUAGE, useValue: Languages.en },
        {
          provide: ActivatedRoute,
          useValue: {
            data: of({
              environment: toInstance({ variables, visible }, Environment),
            }),
          },
        },
      ],
    });
    controller = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(EnvironmentComponent);
    element = fixture.nativeElement;
    fixture.detectChanges();
    controller.match("/api/me").forEach((r) => r.flush(userPlain(user)));
    fixture.detectChanges();
  }

  function rows(): {
    key: string;
    type: string;
    value: string;
  }[] {
    return Array.from(element.querySelectorAll("tr.variable")).map((row) => ({
      key: (row.querySelector("input.key") as HTMLInputElement).value,
      type: typeOf(row),
      value: (row.querySelector("input.value") as HTMLInputElement).value,
    }));
  }

  /** The type a row's select shows. */
  function typeOf(row: Element) {
    return selectedLabel(row.querySelector("select.type"));
  }

  function pickType(index: number, label: string) {
    selectByLabel(row(index).querySelector("select.type"), label);
    fixture.detectChanges();
  }

  function valueInput(index: number) {
    return row(index).querySelector("input.value") as HTMLInputElement;
  }

  function secretBox(index: number) {
    return row(index).querySelector("input.secret") as HTMLInputElement | null;
  }

  function toggle(input: HTMLInputElement) {
    input.click();
    fixture.detectChanges();
  }

  function row(index: number) {
    return element.querySelectorAll("tr.variable")[index];
  }

  function type(input: Element, value: string) {
    (input as HTMLInputElement).value = value;
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new Event("change"));
    fixture.detectChanges();
  }

  function button(text: string): HTMLButtonElement {
    return Array.from(element.querySelectorAll("button")).find((b) =>
      b.textContent.includes(text),
    );
  }

  function settle() {
    tick(UI_DELAY);
    fixture.detectChanges();
  }

  afterEach(() => controller.verify());

  it("lists stored variables without revealing secrets", fakeAsync(() => {
    setup();

    expect(rows()).toEqual([
      { key: "OPENAI_KEY", type: "String", value: "" },
      { key: "RETRIES", type: "Number", value: "3" },
      { key: "DEBUG", type: "Boolean", value: "true" },
    ]);
    expect(
      (row(0).querySelector("input.key") as HTMLInputElement).readOnly,
    ).toBe(false);
    finish();
  }));

  it("saves added and changed variables and keeps untouched secrets", fakeAsync(() => {
    setup();
    type(row(1).querySelector("input.value"), "5");
    button("Add variable").click();
    fixture.detectChanges();
    type(row(3).querySelector("input.key"), "API_URL");
    type(row(3).querySelector("input.value"), "http://shared.piper.test");

    button("Save").click();
    const put = controller.expectOne(ENVIRONMENT_URL);
    put.flush(null);
    settle();
    controller.expectOne(ENVIRONMENT_URL).flush({
      variables: {
        OPENAI_KEY: "[encrypted]",
        RETRIES: 5,
        DEBUG: true,
        API_URL: "[encrypted]",
      },
    });
    fixture.detectChanges();

    expect(put.request.method).toBe("PUT");
    expect(put.request.body).toEqual({
      variables: {
        RETRIES: 5,
        DEBUG: true,
        API_URL: "http://shared.piper.test",
      },
      visible: [],
    });
    expect(rows().map(({ key }) => key)).toEqual([
      "OPENAI_KEY",
      "RETRIES",
      "DEBUG",
      "API_URL",
    ]);
    finish();
  }));

  it("renames a stored variable and keeps its secret", fakeAsync(() => {
    setup();

    type(row(0).querySelector("input.key"), "OPENAI_API_KEY");
    button("Save").click();
    const rename = controller.expectOne(`${ENVIRONMENT_URL}/OPENAI_KEY/rename`);
    rename.flush(null);
    const put = controller.expectOne(ENVIRONMENT_URL);
    put.flush(null);
    settle();
    controller.expectOne(ENVIRONMENT_URL).flush({
      variables: { OPENAI_API_KEY: "[encrypted]", RETRIES: 3, DEBUG: true },
    });
    fixture.detectChanges();

    expect(rename.request.method).toBe("POST");
    expect(rename.request.body).toEqual({ name: "OPENAI_API_KEY" });
    expect(put.request.body).toEqual({
      variables: { RETRIES: 3, DEBUG: true },
      visible: [],
    });
    expect(rows().map(({ key }) => key)).toEqual([
      "OPENAI_API_KEY",
      "RETRIES",
      "DEBUG",
    ]);
    finish();
  }));

  it("shows a Visible Variable's value and masks a Secret Variable's input", fakeAsync(() => {
    setup({ OPENAI_KEY: "[encrypted]", BASE_URL: "https://a", RETRIES: 3 }, [
      "BASE_URL",
    ]);

    expect(rows().map(({ value }) => value)).toEqual(["", "https://a", "3"]);
    expect(valueInput(0).type).toBe("password");
    expect(valueInput(1).type).toBe("text");
    expect(secretBox(0)?.checked).toBe(true);
    expect(secretBox(1)?.checked).toBe(false);
    expect(secretBox(2)).toBeNull();
    finish();
  }));

  it("saves a new string Variable as visible when it isn't secret", fakeAsync(() => {
    setup({});
    button("Add variable").click();
    fixture.detectChanges();
    type(row(0).querySelector("input.key"), "BASE_URL");
    type(valueInput(0), "https://a");
    const secretByDefault = secretBox(0)?.checked;
    toggle(secretBox(0));

    button("Save").click();
    const put = controller.expectOne(ENVIRONMENT_URL);
    put.flush(null);
    settle();
    controller.expectOne(ENVIRONMENT_URL).flush({
      variables: { BASE_URL: "https://a" },
      visible: ["BASE_URL"],
    });
    fixture.detectChanges();

    expect(secretByDefault).toBe(true);
    expect(put.request.body).toEqual({
      variables: { BASE_URL: "https://a" },
      visible: ["BASE_URL"],
    });
    expect(valueInput(0).value).toBe("https://a");
    finish();
  }));

  it("warns that making a stored Secret Variable visible drops its value", fakeAsync(() => {
    setup({ OPENAI_KEY: "[encrypted]" });

    toggle(secretBox(0));
    const placeholder = valueInput(0).placeholder;
    button("Save").click();
    const put = controller.expectOne(ENVIRONMENT_URL);
    put.flush(null);
    settle();
    controller.expectOne(ENVIRONMENT_URL).flush({
      variables: {},
      visible: [],
    });

    expect(placeholder).toBe("The stored value is dropped on save");
    expect(put.request.body).toEqual({
      variables: {},
      visible: ["OPENAI_KEY"],
    });
    finish();
  }));

  it("doesn't save two variables with the same name", fakeAsync(() => {
    setup();

    type(row(1).querySelector("input.key"), "OPENAI_KEY");

    expect(button("Save").disabled).toBe(true);
    finish();
  }));

  it("doesn't rename onto a name another row still has stored", fakeAsync(() => {
    setup();

    type(row(0).querySelector("input.key"), "RETRIES");
    type(row(1).querySelector("input.key"), "OPENAI_KEY");

    expect(button("Save").disabled).toBe(true);
    expect(element.querySelector(".duplicate-name")).not.toBeNull();
    finish();
  }));

  it("retries a save without repeating renames that already landed", fakeAsync(() => {
    expectConsoleError("Process HTTP error 500");
    setup();
    // the failed save opens the error dialog, which needs a tui-root
    const root = popupRoot();
    type(row(0).querySelector("input.key"), "OPENAI_API_KEY");
    type(row(1).querySelector("input.key"), "MAX_RETRIES");

    button("Save").click();
    controller.expectOne(`${ENVIRONMENT_URL}/OPENAI_KEY/rename`).flush(null);
    controller
      .expectOne(`${ENVIRONMENT_URL}/RETRIES/rename`)
      .flush("failed", { status: 500, statusText: "Server Error" });
    settle();
    root.detectChanges();
    const shown = openDialog()?.textContent;
    button("Save").click();
    const retry = controller.expectOne(`${ENVIRONMENT_URL}/RETRIES/rename`);
    retry.flush(null);
    controller.expectOne(ENVIRONMENT_URL).flush(null);
    settle();
    controller.expectOne(ENVIRONMENT_URL).flush({
      variables: { OPENAI_API_KEY: "[encrypted]", MAX_RETRIES: 3, DEBUG: true },
    });

    expect(shown).toContain("failed");
    expect(retry.request.body).toEqual({ name: "MAX_RETRIES" });
    controller.expectNone(`${ENVIRONMENT_URL}/OPENAI_KEY/rename`);
    finish();
  }));

  function askRemove(index: number, root: ComponentFixture<TuiRoot>) {
    (row(index).querySelector("button.remove") as HTMLButtonElement).click();
    fixture.detectChanges();
    root.detectChanges();
    tick();
  }

  it("removes a stored variable after the confirmation", fakeAsync(() => {
    setup();
    const root = popupRoot();

    askRemove(0, root);
    controller.expectNone(`${ENVIRONMENT_URL}/OPENAI_KEY`);
    const question = openDialog().textContent;
    dialogButton("Delete").click();
    const request = controller.expectOne(`${ENVIRONMENT_URL}/OPENAI_KEY`);
    request.flush(null);
    settle();

    expect(question).toContain("Delete variable «OPENAI_KEY»?");
    expect(request.request.method).toBe("DELETE");
    expect(rows().map(({ key }) => key)).toEqual(["RETRIES", "DEBUG"]);
    finish();
  }));

  it("keeps a stored variable when the confirmation is cancelled", fakeAsync(() => {
    setup();
    const root = popupRoot();

    askRemove(0, root);
    dialogButton("Cancel").click();
    settle();

    controller.expectNone(`${ENVIRONMENT_URL}/OPENAI_KEY`);
    expect(rows().map(({ key }) => key)).toEqual([
      "OPENAI_KEY",
      "RETRIES",
      "DEBUG",
    ]);
    finish();
  }));

  it("removes a stored variable by its stored name after an unsaved rename", fakeAsync(() => {
    setup();
    const root = popupRoot();
    type(row(0).querySelector("input.key"), "OPENAI_API_KEY");

    askRemove(0, root);
    const question = openDialog().textContent;
    dialogButton("Delete").click();
    const request = controller.expectOne(`${ENVIRONMENT_URL}/OPENAI_KEY`);
    request.flush(null);
    settle();

    expect(question).toContain("«OPENAI_KEY»");
    expect(request.request.method).toBe("DELETE");
    expect(rows().map(({ key }) => key)).toEqual(["RETRIES", "DEBUG"]);
    finish();
  }));

  it("drops an unsaved variable without asking the server or the user", fakeAsync(() => {
    setup({});
    button("Add variable").click();
    fixture.detectChanges();

    (row(0).querySelector("button.remove") as HTMLButtonElement).click();
    fixture.detectChanges();

    controller.expectNone(() => true);
    expect(openDialog()).toBeNull();
    expect(rows()).toEqual([]);
    finish();
  }));

  it("keeps a stored value whose input is left empty, whatever its type", fakeAsync(() => {
    setup({ OPENAI_KEY: "[encrypted]", RETRIES: 3 });
    pickType(0, "Number");
    type(row(1).querySelector("input.value"), "");

    button("Save").click();
    const put = controller.expectOne(ENVIRONMENT_URL);
    put.flush(null);
    settle();
    controller.expectOne(ENVIRONMENT_URL).flush({ variables: {} });

    expect(put.request.body).toEqual({ variables: {}, visible: [] });
    finish();
  }));

  it("doesn't save a value that doesn't match its type", fakeAsync(() => {
    setup({ RETRIES: 3, DEBUG: true });

    type(row(0).querySelector("input.value"), "three");
    const numberInvalid = button("Save").disabled;
    type(row(0).querySelector("input.value"), "4");
    type(row(1).querySelector("input.value"), "yes");

    expect(numberInvalid).toBe(true);
    expect(button("Save").disabled).toBe(true);
    finish();
  }));

  it("doesn't save a variable with an invalid name", fakeAsync(() => {
    setup({});
    button("Add variable").click();
    fixture.detectChanges();

    type(row(0).querySelector("input.key"), "bad key");

    expect(button("Save").disabled).toBe(true);
    finish();
  }));

  describe("for a user who isn't an admin", () => {
    /** What a read-only row shows, as text. */
    function shown() {
      return Array.from(element.querySelectorAll("tr.variable")).map((row) => ({
        key: row.querySelector(".key").textContent.trim(),
        type: row.querySelector(".type").textContent.trim(),
        value: row.querySelector(".value").textContent.trim(),
        secret: (row.querySelector("input.secret") as HTMLInputElement | null)
          ?.checked,
      }));
    }

    it("shows the variables without letting them change", fakeAsync(() => {
      setup(
        { OPENAI_KEY: "[encrypted]", BASE_URL: "https://a", RETRIES: 3 },
        ["BASE_URL"],
        "owner",
      );

      expect(shown()).toEqual([
        { key: "OPENAI_KEY", type: "String", value: "Stored", secret: true },
        { key: "BASE_URL", type: "String", value: "https://a", secret: false },
        { key: "RETRIES", type: "Number", value: "3", secret: undefined },
      ]);
      expect(
        Array.from(element.querySelectorAll("tr.variable input")).every(
          (input) => (input as HTMLInputElement).disabled,
        ),
      ).toBe(true);
      expect(element.querySelector("select")).toBeNull();
      expect(element.querySelector("button")).toBeNull();
      finish();
    }));

    it("says only admins can change the variables", fakeAsync(() => {
      setup(undefined, [], "owner");

      expect(element.querySelector("h1").textContent.trim()).toBe(
        "Environment",
      );
      expect(element.textContent).toContain("Only admins can change them.");
      finish();
    }));
  });

  it("explains that every project shares the variables", fakeAsync(() => {
    setup();

    expect(element.querySelector("h1").textContent.trim()).toBe("Environment");
    expect(element.textContent).toContain("shared by every project");
    expect(element.textContent).not.toContain("Only admins can change them.");
    expect(element.textContent).not.toContain("bill");
    finish();
  }));
});
