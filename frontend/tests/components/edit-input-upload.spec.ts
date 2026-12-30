import { HttpTestingController } from "@angular/common/http/testing";
import { ChangeDetectionStrategy, Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { By } from "@angular/platform-browser";
import { TuiRoot } from "@taiga-ui/core";
import { EditInputComponent } from "src/app/edit-input/edit-input.component";
import { UI_DELAY } from "src/consts/ui";
import { PROJECT_A_ID } from "../fixtures/plain";
import { configureAppTestingModule } from "../helpers/editor";

/**
 * A file input, with or without a Project whose Assets take its uploads. An
 * archive shows its value as a link, so no spec loads a picture.
 */
@Component({
  selector: "app-upload-host",
  imports: [TuiRoot, EditInputComponent, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <tui-root>
      <app-edit-input
        type="archive"
        label="Archive"
        [assetsProject]="project()"
        [formControl]="control"
      ></app-edit-input>
    </tui-root>
  `,
})
class UploadHostComponent {
  readonly project = signal<string | null>(null);
  control = new FormControl<string>(null);
}

function setup(project: string | null) {
  configureAppTestingModule();
  const fixture = TestBed.createComponent(UploadHostComponent);
  fixture.componentInstance.project.set(project);
  fixture.detectChanges();
  const input: EditInputComponent = fixture.debugElement.query(
    By.directive(EditInputComponent),
  ).componentInstance;

  return {
    fixture,
    input,
    control: fixture.componentInstance.control,
    controller: TestBed.inject(HttpTestingController),
  };
}

describe("EditInputComponent uploads", () => {
  it("stores a pasted image as an artefact and takes its URL", async () => {
    vi.useFakeTimers();
    const page = setup(null);

    page.input.upload(new Blob(["png"], { type: "image/png" }));
    const request = page.controller.expectOne("/api/artefacts");
    request.flush({ url: "https://cdn.test/artefact.png" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect((request.request.body as FormData).has("project")).toBe(false);
    expect(page.control.value).toBe("https://cdn.test/artefact.png");
    page.controller.verify();
  });

  it("stores it as an Asset of the Project it is given, under a name of its own", async () => {
    vi.useFakeTimers();
    const page = setup(PROJECT_A_ID);

    page.input.upload(new Blob(["png"], { type: "image/png" }));
    const request = page.controller.expectOne("/api/assets");
    request.flush({ url: "https://cdn.test/asset.png" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    const body = request.request.body as FormData;
    expect(body.get("project")).toBe(PROJECT_A_ID);
    expect((body.get("file") as File).name).toMatch(/^pasted-\d+\.png$/);
    expect(page.control.value).toBe("https://cdn.test/asset.png");
    page.controller.verify();
  });

  it("keeps the name of a dropped file", async () => {
    vi.useFakeTimers();
    const page = setup(PROJECT_A_ID);

    page.input.upload(new File(["png"], "cat.png", { type: "image/png" }));
    const request = page.controller.expectOne("/api/assets");
    request.flush({ url: "https://cdn.test/cat.png" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(((request.request.body as FormData).get("file") as File).name).toBe(
      "cat.png",
    );
    page.controller.verify();
  });
});
