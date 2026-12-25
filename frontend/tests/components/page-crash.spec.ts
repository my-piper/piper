import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import {
  Component,
  effect,
  inject,
  OnDestroy,
  OnInit,
  signal,
  TemplateRef,
  viewChild,
} from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import {
  provideRouter,
  Router,
  RouterOutlet,
  Routes,
  withNavigationErrorHandler,
} from "@angular/router";
import { provideTaiga, TuiDialogService } from "@taiga-ui/core";
import { of, Subject } from "rxjs";
import { AppComponent } from "src/app/app.component";
import { routerFeatures } from "src/app/app.config";
import { AppLayoutComponent } from "src/app/layout/layout.component";
import { LoadFailedComponent } from "src/app/load-failed/load-failed.component";
import { PageCrashComponent } from "src/app/page-crash/page-crash.component";
import { RoutedDialogComponent } from "src/app/routed-dialog/routed-dialog.component";
import {
  handleNavigationError,
  LAYOUT_FAILED_PATH,
  LOAD_FAILED_PATH,
  loadFailedGuard,
  loadFailureResolver,
} from "src/providers/navigation-error";
import { ProjectManager } from "src/services/project.manager";
import { TopbarService } from "src/services/topbar.service";
import { userEvent } from "vitest/browser";
import { userPlain } from "../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { provideSocketDouble } from "../helpers/socket";

/**
 * A page that throws while it is created or rendered is replaced by an error,
 * wherever the router doesn't see the crash (#1111).
 */

const BUG = "page bug";

function crash(): never {
  throw new Error(BUG);
}

@Component({ template: "<p>healthy page</p>" })
class HealthyComponent {}

@Component({ template: "" })
class ConstructorCrashComponent {
  constructor() {
    crash();
  }
}

@Component({ selector: "app-init-crash", template: "" })
class InitCrashComponent implements OnInit {
  ngOnInit() {
    crash();
  }
}

@Component({ template: "{{ value }}" })
class TemplateCrashComponent {
  get value(): string {
    return crash();
  }
}

@Component({ template: "" })
class EffectCrashComponent {
  constructor() {
    effect(() => crash());
  }
}

@Component({
  imports: [InitCrashComponent],
  template: "<p>around a widget</p><app-init-crash />",
})
class WidgetCrashComponent {}

@Component({
  template: `<ng-template #bar><b data-testid="page-crumb">Mine</b></ng-template
    ><button data-testid="break" (click)="broken.set(true)">Break</button
    ><button data-testid="click-bug" (click)="fail()">Fail</button>{{ value }}`,
})
class LateCrashComponent implements OnInit, OnDestroy {
  private readonly topbar = inject(TopbarService);
  private readonly bar = viewChild.required<TemplateRef<unknown>>("bar");
  readonly broken = signal(false);
  progress = { saving: true };

  get value(): string {
    return this.broken() ? crash() : "still fine";
  }

  ngOnInit() {
    this.topbar.set(this.bar());
  }

  ngOnDestroy() {
    this.topbar.clear(this.bar());
  }

  fail() {
    crash();
  }
}

/** The layout renders the page's top bar, outside its own boundary. */
@Component({
  template: `<ng-template #bar>{{ value }}</ng-template>
    <p>below the bar</p>`,
})
class TopbarCrashComponent implements OnInit, OnDestroy {
  private readonly topbar = inject(TopbarService);
  private readonly bar = viewChild.required<TemplateRef<unknown>>("bar");

  get value(): string {
    return crash();
  }

  ngOnInit() {
    this.topbar.set(this.bar());
  }

  ngOnDestroy() {
    this.topbar.clear(this.bar());
  }
}

@Component({ imports: [RouterOutlet], template: "<router-outlet />" })
class ParentComponent {}

@Component({
  imports: [RoutedDialogComponent],
  template: "<p>dialog host</p><app-routed-dialog />",
})
class DialogHostComponent {}

const pages: Routes = [
  { path: "healthy", component: HealthyComponent },
  { path: "constructor", component: ConstructorCrashComponent },
  { path: "init", component: InitCrashComponent },
  { path: "template", component: TemplateCrashComponent },
  { path: "effect", component: EffectCrashComponent },
  { path: "widget", component: WidgetCrashComponent },
  { path: "topbar", component: TopbarCrashComponent },
  { path: "late", component: LateCrashComponent },
];

const failed = {
  canMatch: [loadFailedGuard],
  resolve: { failure: loadFailureResolver },
  component: LoadFailedComponent,
};

const routes: Routes = [
  { path: LAYOUT_FAILED_PATH, ...failed },
  { path: "bare", children: pages },
  {
    path: "",
    component: AppLayoutComponent,
    children: [
      ...pages,
      { path: "parent", component: ParentComponent, children: pages },
      { path: "dialog", component: DialogHostComponent, children: pages },
      { path: LOAD_FAILED_PATH, ...failed },
    ],
  },
];

let fixture: ComponentFixture<AppComponent>;

const element = () => fixture.nativeElement as HTMLElement;
const find = (id: string) =>
  element().querySelector<HTMLElement>(`[data-testid=${id}]`);
const crashed = () => find("page-crash");
const layout = () => element().querySelector("app-layout");
const dialog = () => element().querySelector("tui-dialog");

async function open(...urls: string[]) {
  seedAuthorization(userPlain("owner"));
  TestBed.configureTestingModule({
    rethrowApplicationErrors: false,
    providers: [
      provideTestConfig(),
      provideTaiga(),
      provideSocketDouble(),
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter(
        routes,
        ...routerFeatures,
        withNavigationErrorHandler(handleNavigationError),
      ),
    ],
  });
  fixture = TestBed.createComponent(AppComponent);
  for (const url of urls) {
    await go(url);
  }
}

async function go(url: string) {
  await TestBed.inject(Router).navigateByUrl(url);
  await fixture.whenStable();
}

/** The layout loads the signed-in user and the menu's counts; nothing else is requested. */
function verifyRequests() {
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me");
  controller.match("/api/me/counts");
  controller.verify();
}

describe("a page that crashes", () => {
  afterEach(() => {
    verifyRequests();
  });

  it.each([
    ["constructor", ["/constructor"]],
    ["ngOnInit", ["/init"]],
    ["template", ["/template"]],
    ["effect", ["/effect"]],
    ["widget", ["/widget"]],
    ["ngOnInit, from another page", ["/healthy", "/init"]],
    ["constructor, from another page", ["/healthy", "/constructor"]],
    ["constructor, inside a new page", ["/healthy", "/parent/constructor"]],
  ])("is replaced by an error inside the layout: %s", async (_what, urls) => {
    expectConsoleError(BUG);

    await open(...urls);

    expect(crashed()?.textContent).toContain("Something went wrong");
    expect(crashed().textContent).toContain("This page stopped working");
    expect(crashed().textContent).toContain("All pipelines");
    expect(element().textContent).not.toContain("around a widget");
    expect(layout()).not.toBeNull();
  });

  it("is replaced when it crashes after it opened, with its top bar", async () => {
    expectConsoleError(BUG);
    await open("/late");
    expect(find("page-crumb")).not.toBeNull();

    find("break").click();
    await fixture.whenStable();

    expect(crashed()).not.toBeNull();
    expect(find("page-crumb")).toBeNull();
  });

  it("stays when only a click handler throws", async () => {
    expectConsoleError(BUG);
    await open("/late");

    find("click-bug").click();
    await fixture.whenStable();

    expect(crashed()).toBeNull();
    expect(element().textContent).toContain("still fine");
  });

  it("gives way to the next page", async () => {
    expectConsoleError(BUG);
    await open("/init");

    await go("/healthy");

    expect(crashed()).toBeNull();
    expect(element().textContent).toContain("healthy page");
  });

  it("is replaced with the layout when its top bar crashes, until it is left", async () => {
    expectConsoleError(BUG);
    await open("/topbar");
    expect(crashed()).not.toBeNull();
    expect(layout()).toBeNull();

    await go("/healthy");

    expect(crashed()).toBeNull();
    expect(layout()).not.toBeNull();
    expect(element().textContent).toContain("healthy page");
  });

  it("is replaced outside the layout too", async () => {
    expectConsoleError(BUG);

    await open("/bare/init");

    expect(crashed()).not.toBeNull();
    expect(layout()).toBeNull();
  });
});

describe("a layout that crashes", () => {
  it("leaves the error page without a layout", async () => {
    expectConsoleError(BUG);
    TestBed.overrideComponent(AppLayoutComponent, {
      set: { providers: [{ provide: TopbarService, useFactory: crash }] },
    });

    await open("/healthy");

    expect(crashed()).not.toBeNull();
    expect(layout()).toBeNull();
  });
});

describe("a routed dialog whose content crashes", () => {
  afterEach(() => {
    verifyRequests();
  });

  it("shows the error in the dialog and keeps the page behind it", async () => {
    expectConsoleError(BUG);

    await open("/dialog/init");

    await expect
      .poll(() => dialog()?.textContent)
      .toContain("This dialog stopped working");
    expect(dialog().textContent).not.toContain("All pipelines");
    expect(element().textContent).toContain("dialog host");
  });

  it("can be closed though it crashed while saving", async () => {
    expectConsoleError(BUG);
    await open("/dialog/late");
    await expect.poll(() => find("break")).not.toBeNull();
    find("break").click();
    await expect.poll(crashed).not.toBeNull();

    await userEvent.keyboard("{Escape}");

    await expect.poll(() => TestBed.inject(Router).url).toBe("/dialog");
    await expect.poll(dialog).toBeNull();
  });
});

describe("PageCrashComponent", () => {
  function render(edited: boolean, leave = false) {
    const pending = signal(edited);
    const saved = new Subject<boolean>();
    const flush = vi.fn(() => saved);
    const confirm = vi.fn(() => of(leave));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: ProjectManager,
          useValue: { pending, flush },
        },
        { provide: TuiDialogService, useValue: { open: confirm } },
      ],
    });
    const reload = vi
      .spyOn(
        PageCrashComponent.prototype as unknown as { reload(): void },
        "reload",
      )
      .mockImplementation(() => undefined);
    const page = TestBed.createComponent(PageCrashComponent);
    page.detectChanges();
    const retry = () =>
      page.nativeElement.querySelector("button").click() as void;
    return { page, pending, saved, flush, confirm, reload, retry };
  }

  it("reloads at once when nothing is pending", () => {
    const { flush, reload, retry } = render(false);

    retry();

    expect(flush).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("saves an edit that arrived after the crash before it reloads", () => {
    const { pending, saved, flush, reload, retry } = render(false);
    pending.set(true);

    retry();
    expect(flush).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    saved.next(true);
    saved.complete();

    expect(reload).toHaveBeenCalledOnce();
  });

  it("saves pending edits when it appears and reloads once they are stored", () => {
    const { saved, flush, confirm, reload, retry } = render(true);
    expect(flush).toHaveBeenCalledOnce();

    retry();
    expect(reload).not.toHaveBeenCalled();
    saved.next(true);
    saved.complete();

    expect(reload).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each([
    ["stays", false, 0],
    ["reloads", true, 1],
  ])("asks when the edits can't be saved, and %s", (_what, leave, reloads) => {
    const { saved, confirm, reload, retry } = render(true, leave);
    retry();
    saved.next(false);
    saved.complete();

    expect(confirm).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledTimes(reloads);
  });

  it("does not reload another page once it is left", () => {
    const { page, saved, reload, retry } = render(true);
    retry();

    page.destroy();
    saved.next(true);
    saved.complete();

    expect(reload).not.toHaveBeenCalled();
  });
});
