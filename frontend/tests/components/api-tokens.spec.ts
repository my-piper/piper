import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { ApiTokensComponent } from "src/app/api-tokens/api-tokens.component";
import { UI_DELAY } from "src/consts/ui";
import { Plain, userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { configureAppTestingModule } from "../helpers/editor";
import {
  dialogButton,
  markedInvalid,
  openDialog,
  popupRoot,
} from "../helpers/taiga";

/**
 * Wire contract (backend/api/me/api-tokens): GET /api/me/api-tokens lists the
 * caller's active tokens without secrets; POST takes `{ name, expiresAt }`
 * (null never expires) and answers with the record plus `token`; DELETE
 * /api/me/api-tokens/:_id revokes one and answers 204.
 */
const URL = "/api/me/api-tokens";

function tokenPlain(_id: string, changes: Plain = {}): Plain {
  return {
    _id,
    name: `Token ${_id}`,
    hint: `pip_${_id}_`,
    createdAt: "2026-01-02T03:04:05.000Z",
    expiresAt: null,
    ...changes,
  };
}

async function setup(tokens: Plain[] = [tokenPlain("t1"), tokenPlain("t2")]) {
  seedAuthorization(userPlain("owner"));
  configureAppTestingModule([{ path: "api-tokens", children: [] }]);
  const fixture = TestBed.createComponent(ApiTokensComponent);
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
  controller
    .expectOne((r) => r.method === "GET" && r.url === URL)
    .flush(tokens);
  await vi.advanceTimersByTimeAsync(UI_DELAY);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;
  const column = (n: number) =>
    Array.from(element.querySelectorAll(`tbody tr td:nth-child(${n})`)).map(
      (td) => td.textContent.trim(),
    );
  const typeName = (name: string) => {
    const input = element.querySelector<HTMLInputElement>("#api-token-name");
    input.value = name;
    input.dispatchEvent(new Event("input"));
  };
  const submit = () => {
    element
      .querySelector<HTMLButtonElement>("form.create button[type=submit]")
      .click();
    fixture.detectChanges();
  };
  return { fixture, controller, element, column, typeName, submit };
}

describe("ApiTokensComponent", () => {
  it("lists the tokens by name and hint, never their secrets", async () => {
    vi.useFakeTimers();
    const page = await setup([
      tokenPlain("t1", { lastUsedAt: "2026-01-03T03:04:05.000Z" }),
      tokenPlain("t2", { expiresAt: "2027-01-02T03:04:05.000Z" }),
    ]);

    expect(page.column(1)).toEqual(["Token t1", "Token t2"]);
    expect(page.column(2)).toEqual(["pip_t1_…", "pip_t2_…"]);
    expect(page.column(4)[0]).toBe("Never");
    expect(page.column(4)[1]).toContain("2027");
    expect(page.column(5)[1]).toBe("Never used");
    page.controller.verify();
  });

  it("creates a token with a trimmed name and a year's expiry, then shows it once", async () => {
    vi.useFakeTimers();
    const page = await setup([]);

    page.typeName("  CI  ");
    page.submit();
    const request = page.controller.expectOne(
      (r) => r.method === "POST" && r.url === URL,
    );
    request.flush(tokenPlain("t3", { name: "CI", token: "pip_t3_secret" }));
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    const { name, expiresAt } = request.request.body;
    expect(name).toBe("CI");
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(
      Date.now() + 364 * 86_400_000,
    );
    expect(
      page.element.querySelector<HTMLTextAreaElement>(
        "[data-testid=created-api-token]",
      ).value,
    ).toBe("pip_t3_secret");
    expect(page.column(1)).toEqual(["CI"]);
    page.controller.verify();
  });

  it("doesn't send a blank name", async () => {
    vi.useFakeTimers();
    const page = await setup([]);

    page.typeName("   ");
    page.submit();

    expect(markedInvalid(page.element.querySelector("#api-token-name"))).toBe(
      true,
    );
    page.controller.expectNone((r) => r.method === "POST");
    page.controller.verify();
  });

  it("revokes a token after the confirmation", async () => {
    vi.useFakeTimers();
    const page = await setup();
    const root = popupRoot();

    page.element
      .querySelector<HTMLButtonElement>("tbody tr button.revoke")
      .click();
    page.fixture.detectChanges();
    root.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    page.controller.expectNone(`${URL}/t1`);
    const question = openDialog().textContent;
    dialogButton("Delete").click();
    const request = page.controller.expectOne(`${URL}/t1`);
    request.flush(null, { status: 204, statusText: "No Content" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    expect(question).toContain("Revoke API token?");
    expect(question).toContain("«Token t1» stops working");
    expect(request.request.method).toBe("DELETE");
    expect(page.column(1)).toEqual(["Token t2"]);
    page.controller.verify();
  });

  it("says so when there are no tokens", async () => {
    vi.useFakeTimers();
    const page = await setup([]);

    expect(page.element.querySelector("tbody tr.empty").textContent).toContain(
      "No API tokens yet",
    );
    page.controller.verify();
  });
});
