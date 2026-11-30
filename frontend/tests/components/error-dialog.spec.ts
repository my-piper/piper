import { Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideTaiga } from "@taiga-ui/core";
import { ErrorDialogComponent } from "src/app/error-dialog/error-dialog.component";
import { DataError, DisplayError } from "src/models/errors";
import { openDialog, popupRoot } from "../helpers/taiga";

describe("ErrorDialogComponent", () => {
  @Component({
    template: `<app-error-dialog [error]="error()" />`,
    imports: [ErrorDialogComponent],
  })
  class HostComponent {
    readonly error = signal<DisplayError | null>(null);
  }

  function render(details: object | object[]) {
    TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [provideTaiga()],
    });
    const fixture = TestBed.createComponent(HostComponent);
    const root = popupRoot();
    const error = new DataError("Can't save");
    error.details = details;
    fixture.componentInstance.error.set(error);
    fixture.detectChanges();
    root.detectChanges();
    return fixture;
  }

  function shownDetails(): string[] {
    return Array.from(openDialog()?.querySelectorAll("li") ?? []).map((li) =>
      li.textContent.trim(),
    );
  }

  it("shows string details one per line", () => {
    render(["title: too short", "nodes: required"] as unknown as object[]);

    expect(shownDetails()).toEqual(["title: too short", "nodes: required"]);
  });

  it("shows an object detail as its key: value pairs", () => {
    render({ input: "count", value: "abc", type: "integer" });

    expect(shownDetails()).toEqual(["input: count, value: abc, type: integer"]);
  });

  it("shows non-string values as JSON", () => {
    render({ input: "size", value: { width: 1 } });

    expect(shownDetails()).toEqual(['input: size, value: {"width":1}']);
  });

  it("shows an object detail's message", () => {
    render([{ message: "Port is taken", field: "port" }]);

    expect(shownDetails()).toEqual(["Port is taken"]);
  });

  it("shows no list for empty details", () => {
    render({});

    expect(openDialog()?.textContent).toContain("Can't save");
    expect(openDialog()?.querySelector("ul")).toBeNull();
  });

  it("shows no list for a code-only detail", () => {
    render({ code: "sso_disabled" });

    expect(openDialog()?.querySelector("ul")).toBeNull();
  });
});
