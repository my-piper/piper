import {
  Component,
  inject,
  OnDestroy,
  OnInit,
  signal,
  TemplateRef,
  viewChild,
} from "@angular/core";
import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { ReactiveFormsModule } from "@angular/forms";
import { CommonModule } from "@angular/common";
import {
  provideRouter,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from "@angular/router";
import { RouterTestingHarness } from "@angular/router/testing";
import {
  TUI_BREAKPOINT,
  TuiButton,
  TuiDataList,
  TuiDialog,
  TuiDropdown,
  TuiHint,
  TuiIcon,
} from "@taiga-ui/core";
import { TuiNavigation } from "@taiga-ui/layout";
import { AppLayoutComponent } from "src/app/layout/layout.component";
import { MeUserComponent } from "src/app/me-user/me-user.component";
import { ConnectedAccountsComponent } from "src/app/connected-accounts/connected-accounts.component";
import { ErrorDialogComponent } from "src/app/error-dialog/error-dialog.component";
import { SelectThemeComponent } from "src/app/select-theme/select-theme.component";
import { CanPipe } from "src/pipes/can";
import { SIDEBAR_KEY } from "src/consts/core";
import { TopbarService } from "src/services/topbar.service";
import { userPlain } from "../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../helpers/config";
import { provideSocketDouble } from "../helpers/socket";

@Component({ template: "<p>page</p>" })
class PageStubComponent {}

/** A page that fills the top bar, like the project page. */
@Component({
  template: `<ng-template #bar
      ><b data-testid="page-crumb">Mine</b></ng-template
    >
    <ng-template #act
      ><button data-testid="page-action">Go</button></ng-template
    >
    <p>page</p>`,
})
class TopbarPageStubComponent implements OnInit, OnDestroy {
  private readonly topbar = inject(TopbarService);
  readonly bar = viewChild.required<TemplateRef<unknown>>("bar");
  readonly act = viewChild.required<TemplateRef<unknown>>("act");

  ngOnInit() {
    this.topbar.set(this.bar());
    this.topbar.setActions(this.act());
  }

  ngOnDestroy() {
    this.topbar.clear(this.bar());
    this.topbar.clearActions(this.act());
  }
}

type Breakpoint = "desktopLarge" | "desktopSmall" | "mobile";

describe("AppLayoutComponent", () => {
  async function render(
    kind: "owner" | "admin" = "owner",
    breakpoint: Breakpoint = "desktopLarge",
  ) {
    seedAuthorization(userPlain(kind));
    const viewport = signal<Breakpoint>(breakpoint);
    TestBed.configureTestingModule({
      imports: [
        CommonModule,
        RouterOutlet,
        ReactiveFormsModule,
        RouterLink,
        RouterLinkActive,
        TuiButton,
        TuiIcon,
        ...TuiDataList,
        ...TuiDropdown,
        ...TuiHint,
        ...TuiNavigation,
        TuiDialog,
        ErrorDialogComponent,
        ConnectedAccountsComponent,
        AppLayoutComponent,
        MeUserComponent,
        SelectThemeComponent,
        CanPipe,
      ],
      providers: [
        provideTestConfig(),
        provideSocketDouble(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: TUI_BREAKPOINT, useValue: viewport },
        provideRouter([
          {
            path: "",
            component: AppLayoutComponent,
            children: [
              { path: "projects", component: PageStubComponent },
              { path: "launches", component: PageStubComponent },
              { path: "own-bar", component: TopbarPageStubComponent },
              {
                path: "canvas",
                component: PageStubComponent,
                data: { fullBleed: true },
              },
            ],
          },
        ]),
      ],
    });
    const harness = await RouterTestingHarness.create();
    const controller = TestBed.inject(HttpTestingController);
    return { harness, controller, viewport };
  }

  async function open(harness: RouterTestingHarness, url: string) {
    await harness.navigateByUrl(url);
    harness.detectChanges();
    return harness.fixture.nativeElement as HTMLElement;
  }

  function sidebar(element: HTMLElement) {
    return element.querySelector("[data-testid=app-sidebar]");
  }

  function sidebarLabels(element: HTMLElement) {
    return Array.from(sidebar(element).querySelectorAll("a.item")).map((item) =>
      item.getAttribute("aria-label"),
    );
  }

  function sidebarRowLabels(element: HTMLElement) {
    return Array.from(sidebar(element).querySelectorAll(".item .label")).map(
      (label) => label.textContent.trim(),
    );
  }

  function toggle(element: HTMLElement) {
    return element.querySelector<HTMLButtonElement>(
      "[data-testid=sidebar-toggle]",
    );
  }

  afterEach(() => {
    TestBed.inject(HttpTestingController).match(() => true);
    localStorage.removeItem(SIDEBAR_KEY);
  });

  it("lists the global sections in the sidebar for a regular user", async () => {
    const { harness } = await render("owner");

    const element = await open(harness, "/projects");

    expect(sidebarLabels(element)).toEqual([
      "Pipelines",
      "Launches",
      "Assets",
      "Environment",
    ]);
  });

  it("adds the admin sections for an admin", async () => {
    const { harness } = await render("admin");

    const element = await open(harness, "/projects");

    expect(sidebarLabels(element)).toEqual([
      "Node packages",
      "Pipelines",
      "Launches",
      "Assets",
      "Environment",
      "Drafts",
      "Users",
      "Teams",
      "Settings",
    ]);
  });

  it("marks the section of the current route active and names it in the top bar", async () => {
    const { harness } = await render("owner");

    const element = await open(harness, "/projects");

    const active = sidebar(element).querySelector("a.item.active");
    expect(active?.getAttribute("aria-label")).toBe("Pipelines");
    expect(
      element.querySelector("[data-testid=app-crumbs] b")?.textContent,
    ).toBe("Pipelines");
  });

  it("shows no badge next to the section's crumb", async () => {
    const { harness } = await render("owner");

    const launches = await open(harness, "/launches");
    const launchesBadge = launches.querySelector(
      "[data-testid=app-crumbs] [tuiBadge]",
    );
    const pipelines = await open(harness, "/projects");
    const pipelinesBadge = pipelines.querySelector(
      "[data-testid=app-crumbs] [tuiBadge]",
    );

    expect(launchesBadge).toBeNull();
    expect(pipelinesBadge).toBeNull();
  });

  it("names no section in the top bar outside the global sections", async () => {
    const { harness } = await render("owner");

    const element = await open(harness, "/canvas");

    expect(element.querySelector("[data-testid=app-crumbs] b")).toBeNull();
  });

  it("lets a page fill the top bar while it is open", async () => {
    const { harness } = await render("owner");

    const page = await open(harness, "/own-bar");
    const pageCrumb = page.querySelector(
      "[data-testid=page-crumb]",
    )?.textContent;
    const pageSection = page.querySelector("[data-testid=app-crumbs]");
    const pageAction = page.querySelector(
      "[data-testid=app-topbar-actions] [data-testid=page-action]",
    );
    const list = await open(harness, "/projects");

    expect(pageCrumb).toBe("Mine");
    expect(pageSection).toBeNull();
    expect(pageAction).not.toBeNull();
    expect(list.querySelector("[data-testid=app-topbar-actions]")).toBeNull();
    expect(list.querySelector("[data-testid=page-crumb]")).toBeNull();
    expect(list.querySelector("[data-testid=app-crumbs] b")?.textContent).toBe(
      "Pipelines",
    );
  });

  it("puts the mark first, linked to the site, and the theme menu last", async () => {
    const { harness } = await render("owner");

    const element = await open(harness, "/projects");

    const items = Array.from(sidebar(element).children);
    expect(items[0].getAttribute("data-testid")).toBe("app-logo");
    expect(items[0].getAttribute("href")).toBeTruthy();
    expect(items.at(-1).getAttribute("data-testid")).toBe("theme-menu");
  });

  it("keeps the sidebar collapsed to icons by default", async () => {
    const { harness } = await render("owner");

    const element = await open(harness, "/projects");

    expect(sidebar(element).classList.contains("expanded")).toBe(false);
    expect(sidebarRowLabels(element)).toEqual([]);
    expect(toggle(element).getAttribute("aria-expanded")).toBe("false");
    expect(toggle(element).getAttribute("aria-label")).toBe("Expand sidebar");
  });

  it("expands the sidebar to labelled rows and collapses it again", async () => {
    const { harness } = await render("owner");
    const element = await open(harness, "/projects");

    toggle(element).click();
    harness.detectChanges();
    const expandedLabels = sidebarRowLabels(element);
    const expandedState = toggle(element).getAttribute("aria-expanded");
    const stored = localStorage.getItem(SIDEBAR_KEY);
    toggle(element).click();
    harness.detectChanges();

    expect(expandedLabels).toEqual([
      "Pipelines",
      "Launches",
      "Assets",
      "Environment",
      "Collapse sidebar",
      "Theme",
    ]);
    expect(expandedState).toBe("true");
    expect(stored).toBe("expanded");
    expect(sidebarRowLabels(element)).toEqual([]);
    expect(localStorage.getItem(SIDEBAR_KEY)).toBe("collapsed");
  });

  it("restores the expanded sidebar from the browser's storage", async () => {
    localStorage.setItem(SIDEBAR_KEY, "expanded");
    const { harness } = await render("owner");

    const element = await open(harness, "/projects");

    expect(sidebar(element).classList.contains("expanded")).toBe(true);
    expect(sidebarRowLabels(element)).toContain("Pipelines");
  });

  it("replaces the sidebar with a top bar drawer on mobile", async () => {
    const { harness } = await render("owner", "mobile");

    const element = await open(harness, "/projects");

    expect(sidebar(element)).toBeNull();
    expect(
      element.querySelector("[data-testid=navigation-drawer]"),
    ).not.toBeNull();
  });

  it("closes the drawer after navigating", async () => {
    const { harness } = await render("owner", "mobile");
    await open(harness, "/projects");
    const component = harness.fixture.debugElement.query(
      (node) => node.componentInstance instanceof AppLayoutComponent,
    ).componentInstance as AppLayoutComponent;
    component.drawerOpen.set(true);

    await open(harness, "/canvas");

    expect(TestBed.inject(Router).url).toBe("/canvas");
    expect(component.drawerOpen()).toBe(false);
  });

  it("closes the drawer when the viewport leaves the mobile breakpoint", async () => {
    const { harness, viewport } = await render("owner", "mobile");
    await open(harness, "/projects");
    const component = harness.fixture.debugElement.query(
      (node) => node.componentInstance instanceof AppLayoutComponent,
    ).componentInstance as AppLayoutComponent;
    component.drawerOpen.set(true);

    viewport.set("desktopSmall");
    harness.detectChanges();
    viewport.set("mobile");
    harness.detectChanges();

    expect(component.drawerOpen()).toBe(false);
  });

  it("keeps the sidebar and no drawer on desktop", async () => {
    const { harness } = await render("owner", "desktopSmall");

    const element = await open(harness, "/projects");

    expect(sidebar(element)).not.toBeNull();
    expect(element.querySelector("[data-testid=navigation-drawer]")).toBeNull();
  });

  it("shows the footer on content pages and hides it on full-bleed pages", async () => {
    const { harness } = await render("owner");

    const content = await open(harness, "/projects");
    const contentFooter = content.querySelector("[data-testid=app-footer]");
    const contentBleeds = content
      .querySelector("main")
      .classList.contains("full-bleed");
    const canvas = await open(harness, "/canvas");

    expect(contentFooter?.textContent).toContain("test footer");
    expect(contentBleeds).toBe(false);
    expect(canvas.querySelector("[data-testid=app-footer]")).toBeNull();
    expect(canvas.querySelector("main").classList.contains("full-bleed")).toBe(
      true,
    );
  });

  describe("menu counts", () => {
    async function openCounted(
      kind: "owner" | "admin",
      counts: { projects: number; drafts?: number },
    ) {
      const rendered = await render(kind);
      const element = await open(rendered.harness, "/projects");
      rendered.controller.expectOne("/api/me/counts").flush(counts);
      rendered.harness.detectChanges();
      return { ...rendered, element };
    }

    function count(element: ParentNode, path: string) {
      return (
        element
          .querySelector(`[data-testid=count-${path}]`)
          ?.textContent.trim() ?? null
      );
    }

    function spoken(element: HTMLElement, path: string) {
      return element
        .querySelector(`[data-testid=nav-${path}]`)
        .getAttribute("aria-label");
    }

    it("shows both numbers in the expanded sidebar", async () => {
      localStorage.setItem(SIDEBAR_KEY, "expanded");

      const { element } = await openCounted("admin", {
        projects: 1200,
        drafts: 3,
      });

      expect(count(element, "projects")).toBe("999+");
      expect(count(element, "drafts")).toBe("3");
      expect(spoken(element, "projects")).toBe("Pipelines, 1200");
      expect(spoken(element, "drafts")).toBe("Drafts, 3 awaiting publish");
    });

    it("shows only the Drafts badge in the collapsed rail", async () => {
      const { element } = await openCounted("admin", {
        projects: 42,
        drafts: 120,
      });

      expect(count(element, "projects")).toBeNull();
      expect(count(element, "drafts")).toBe("99+");
    });

    it("hides zeros", async () => {
      localStorage.setItem(SIDEBAR_KEY, "expanded");

      const { element } = await openCounted("admin", {
        projects: 0,
        drafts: 0,
      });

      expect(count(element, "projects")).toBeNull();
      expect(count(element, "drafts")).toBeNull();
      expect(spoken(element, "drafts")).toBe("Drafts");
    });
  });
});
