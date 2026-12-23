import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import {
  ActivatedRoute,
  Data,
  provideRouter,
  Router,
  RouterOutlet,
} from "@angular/router";
import { provideTaiga, TuiRoot } from "@taiga-ui/core";
import { userEvent } from "vitest/browser";
import { RoutedDialogComponent } from "src/app/routed-dialog/routed-dialog.component";

/**
 * app-routed-dialog (#348) shows the host route's children in a tuiDialog:
 * open while a child is active, labelled by the child's data.dialogLabel,
 * sized by the host unless the child sets data.dialogSize,
 * and closing navigates back to the host, keeping the query on request.
 * Esc always closes it unless the content is saving; a click outside closes
 * it unless the host turns that off for a form (#479).
 */

@Component({
  selector: "app-test-root",
  imports: [TuiRoot, RouterOutlet],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: "<tui-root><router-outlet /></tui-root>",
})
class RootComponent {}

@Component({
  selector: "app-test-host",
  imports: [RoutedDialogComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `<app-routed-dialog
    size="m"
    [closeOnClickOutside]="closeOnClickOutside()"
    [keepQuery]="keepQuery()"
    (activate)="activated.push($event)"
  />`,
})
class HostComponent {
  readonly closeOnClickOutside = signal(true);
  readonly keepQuery = signal<boolean | readonly string[]>(false);
  activated: unknown[] = [];
}

@Component({
  selector: "app-test-child",
  changeDetection: ChangeDetectionStrategy.Eager,
  template: "<p>{{ name }}</p>",
})
class ChildComponent {
  progress = { saving: false };
  name = inject(ActivatedRoute).snapshot.paramMap.get("name") ?? "new";
}

let fixture: ComponentFixture<RootComponent>;
let router: Router;

const dialog = () => document.querySelector("tui-dialog");
const label = () => dialog()?.querySelector("header h2")?.textContent.trim();

function host(): HostComponent {
  return fixture.debugElement.query(
    (d) => d.componentInstance instanceof HostComponent,
  ).componentInstance;
}

function render() {
  fixture.detectChanges();
}

async function setup(
  url: string,
  {
    closeOnClickOutside = true,
    keepQuery = false as boolean | readonly string[],
  } = {},
) {
  TestBed.configureTestingModule({
    providers: [
      provideTaiga(),
      provideRouter([
        { path: "other", component: ChildComponent },
        {
          path: "items",
          component: HostComponent,
          children: [
            {
              path: "add",
              component: ChildComponent,
              data: { dialogLabel: "Add item" },
            },
            {
              path: "short",
              component: ChildComponent,
              data: { dialogLabel: "Short form", dialogSize: "s" },
            },
            {
              path: ":name",
              component: ChildComponent,
              data: {
                dialogLabel: ({ name }: Data) => `Edit item: ${name}`,
              },
              resolve: { name: () => "resolved" },
            },
          ],
        },
      ]),
    ],
  });
  fixture = TestBed.createComponent(RootComponent);
  router = TestBed.inject(Router);
  await router.navigateByUrl(url);
  render();
  host().closeOnClickOutside.set(closeOnClickOutside);
  host().keepQuery.set(keepQuery);
  render();
}

describe("RoutedDialogComponent", () => {
  it("stays closed while no child route is active", async () => {
    await setup("/items");

    render();

    expect(dialog()).toBeNull();
    expect(host().activated).toEqual([]);
  });

  it("opens on a child route with the route's label and content", async () => {
    await setup("/items/add");

    await expect
      .poll(() => {
        render();
        return dialog()?.textContent;
      })
      .toContain("new");

    expect(label()).toBe("Add item");
    expect(dialog().getAttribute("data-size")).toBe("m");
    expect(host().activated[0]).toBeInstanceOf(ChildComponent);
  });

  it("takes the child's data.dialogSize over the host's size", async () => {
    await setup("/items/short");

    await expect
      .poll(() => {
        render();
        return dialog()?.getAttribute("data-size");
      })
      .toBe("s");
    expect(label()).toBe("Short form");
  });

  it("labels the dialog from the child's resolved data", async () => {
    await setup("/items/a");
    await expect
      .poll(() => {
        render();
        return label();
      })
      .toBe("Edit item: resolved");

    await router.navigateByUrl("/items/add");
    render();

    await expect
      .poll(() => {
        render();
        return label();
      })
      .toBe("Add item");
  });

  // the router creates the host before the child route has its snapshot (#1105)
  it("opens on a child route reached from another page", async () => {
    await setup("/items");
    await router.navigateByUrl("/other");
    render();

    await router.navigateByUrl("/items/short");

    await expect
      .poll(() => {
        render();
        return label();
      })
      .toBe("Short form");
    expect(router.url).toBe("/items/short");
    expect(dialog().getAttribute("data-size")).toBe("s");
  });

  for (const [keepQuery, url, kept] of [
    [false, "/items", "dropping"],
    [true, "/items?tag=image&id=out", "keeping"],
    [["tag"], "/items?tag=image", "keeping only the named parameters of"],
  ] as const) {
    it(`returns to the host route on close, ${kept} the query`, async () => {
      await setup("/items/add?tag=image&id=out", { keepQuery });
      await expect
        .poll(() => {
          render();
          return dialog();
        })
        .toBeTruthy();

      dialog().querySelector<HTMLElement>("button[tuiButtonX]").click();

      await expect
        .poll(() => {
          render();
          return router.url;
        })
        .toBe(url);
      await expect
        .poll(() => {
          render();
          return dialog();
        })
        .toBeNull();
    });
  }

  async function opened() {
    await expect
      .poll(() => {
        render();
        return dialog();
      })
      .toBeTruthy();
  }

  async function closed() {
    await expect
      .poll(() => {
        render();
        return router.url;
      })
      .toBe("/items");
    await expect
      .poll(() => {
        render();
        return dialog();
      })
      .toBeNull();
  }

  // a press at the page corner lands on the overlay, outside the dialog box
  function clickOutside() {
    for (const type of ["mousedown", "mouseup"]) {
      document.body.dispatchEvent(
        new MouseEvent(type, { bubbles: true, clientX: 5, clientY: 5 }),
      );
    }
  }

  for (const closeOnClickOutside of [true, false]) {
    it(`closes on Escape${closeOnClickOutside ? "" : " when a click outside does not"}`, async () => {
      await setup("/items/add", { closeOnClickOutside });
      await opened();

      await userEvent.keyboard("{Escape}");

      await closed();
    });
  }

  it("closes on a click outside by default", async () => {
    await setup("/items/add");
    await opened();

    clickOutside();

    await closed();
  });

  it("ignores a click outside when closeOnClickOutside is off", async () => {
    await setup("/items/add", { closeOnClickOutside: false });
    await opened();

    clickOutside();
    render();

    expect(router.url).toBe("/items/add");
    expect(dialog()).not.toBeNull();
  });

  it("ignores Escape while the content is saving", async () => {
    await setup("/items/add");
    await opened();
    (host().activated[0] as ChildComponent).progress.saving = true;

    await userEvent.keyboard("{Escape}");
    render();

    expect(router.url).toBe("/items/add");
    expect(dialog()).not.toBeNull();

    (host().activated[0] as ChildComponent).progress.saving = false;
    await userEvent.keyboard("{Escape}");

    await closed();
  });
});
