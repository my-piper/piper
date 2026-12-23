import { Location } from "@angular/common";
import { Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import {
  provideRouter,
  Router,
  RouterOutlet,
  Routes,
  withNavigationErrorHandler,
} from "@angular/router";
import { RouterTestingHarness } from "@angular/router/testing";
import { throwError } from "rxjs";
import { routerFeatures } from "src/app/app.config";
import { LoadFailedComponent } from "src/app/load-failed/load-failed.component";
import {
  InternalError,
  MissingPageError,
  NotFoundError,
} from "src/models/errors";
import {
  handleNavigationError,
  LOAD_FAILED_PATH,
  loadFailedGuard,
  loadFailureResolver,
} from "src/providers/navigation-error";
import { ProjectManager } from "src/services/project.manager";
import { expectConsoleError } from "../../helpers/console";

@Component({ template: "<p>page</p>" })
class PageStubComponent {}

@Component({ imports: [RouterOutlet], template: "<router-outlet />" })
class LayoutStubComponent {}

@Component({ template: "" })
class CrashingStubComponent {
  constructor() {
    throw new Error("page bug");
  }
}

const failing = (path: string, error: () => unknown): Routes[number] => ({
  path,
  component: PageStubComponent,
  resolve: { value: () => throwError(error) },
});

const routes: Routes = [
  { path: "login", component: PageStubComponent },
  { path: "open", component: PageStubComponent },
  failing(
    "gone",
    () =>
      new MissingPageError({
        title: "Launch not found",
        back: { link: "/launches", label: "All launches" },
      }),
  ),
  failing("missing", () => new NotFoundError("Not found")),
  failing("down", () => new InternalError("Down")),
  failing("broken", () => new Error("resolver bug")),
  { path: "crash", component: CrashingStubComponent },
  {
    path: "parent",
    component: LayoutStubComponent,
    children: [
      { path: "open", component: PageStubComponent },
      { path: "crash", component: CrashingStubComponent },
    ],
  },
  // nested as in src/app/app.routes.ts: the outlet inside creates the
  // component after the navigation
  {
    path: "",
    component: LayoutStubComponent,
    children: [
      {
        path: LOAD_FAILED_PATH,
        canMatch: [loadFailedGuard],
        resolve: { failure: loadFailureResolver },
        component: LoadFailedComponent,
      },
    ],
  },
];

async function setup() {
  TestBed.configureTestingModule({
    providers: [
      provideRouter(
        routes,
        ...routerFeatures,
        withNavigationErrorHandler(handleNavigationError),
      ),
      {
        provide: ProjectManager,
        useValue: { status: (): null => null },
      },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const text = () => harness.routeNativeElement?.textContent ?? "";
  return { harness, text };
}

describe("handleNavigationError", () => {
  it.each([
    ["/gone", "Launch not found", "All launches"],
    ["/missing", "Page not found", "All pipelines"],
    ["/down", "This page could not be loaded", "Try again"],
  ])("shows %s as «%s» when it is the first page", async (url, title, way) => {
    const { harness, text } = await setup();

    await harness.navigateByUrl(url);

    expect(text()).toContain(title);
    expect(text()).toContain(way);
  });

  it("logs an error HttpService did not", async () => {
    expectConsoleError("Could not open /broken");
    const { harness, text } = await setup();

    await harness.navigateByUrl("/broken");

    expect(text()).toContain("This page could not be loaded");
  });

  it("shows the error after signing in, over the login page", async () => {
    const { harness, text } = await setup();
    await harness.navigateByUrl("/login");

    await harness.navigateByUrl("/gone");

    expect(text()).toContain("Launch not found");
  });

  it("keeps a page that is open", async () => {
    const { harness, text } = await setup();
    await harness.navigateByUrl("/open");

    const navigation = harness.navigateByUrl("/gone");

    await expect(navigation).rejects.toBeInstanceOf(MissingPageError);
    expect(text()).toContain("page");
    expect(TestBed.inject(Router).url).toBe("/open");
  });

  it.each([
    ["a page", "/open", "/crash"],
    ["a page inside an open one", "/parent/open", "/parent/crash"],
  ])(
    "shows the error when %s crashes while it opens (#1106)",
    async (_what, from, to) => {
      expectConsoleError(`Could not open ${to}`);
      const { harness, text } = await setup();
      await harness.navigateByUrl(from);

      await harness.navigateByUrl(to);

      expect(text()).toContain("This page could not be loaded");
      expect(text()).toContain("Something went wrong while opening it");
      expect(text()).not.toContain("Check your connection");
      expect(TestBed.inject(Location).path()).toBe(to);
    },
  );
});
