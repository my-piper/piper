import { provideHttpClient, withXhr } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import {
  ActivatedRouteSnapshot,
  convertToParamMap,
  provideRouter,
  Router,
  UrlTree,
} from "@angular/router";
import { firstValueFrom } from "rxjs";
import { childLaunchGuard } from "src/guards/child-launch.guard";
import { nestedLaunchesFilterResolver } from "src/resolvers/launches-filter";
import { userPlain } from "../../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../../helpers/config";
import { inInjectionContext } from "../../helpers/injection";

/**
 * `/launches/:id/child/:node` asks GET /api/launches?parent=&parentNode= for
 * the Child Launches the node started (backend/api/launches/list.ts).
 */
function setup() {
  seedAuthorization(userPlain("owner"));
  TestBed.configureTestingModule({
    providers: [
      provideTestConfig(),
      provideRouter([]),
      provideHttpClient(withXhr()),
      provideHttpClientTesting(),
    ],
  });
  return {
    router: TestBed.inject(Router),
    controller: TestBed.inject(HttpTestingController),
    guard: inInjectionContext(childLaunchGuard),
  };
}

function childRoute(): ActivatedRouteSnapshot {
  return {
    paramMap: convertToParamMap({ node: "call_summary" }),
    parent: { paramMap: convertToParamMap({ id: "parent1" }) },
  } as unknown as ActivatedRouteSnapshot;
}

async function redirect(answer: (request: TestRequest) => void) {
  const { router, controller, guard } = setup();
  const result = firstValueFrom(guard(childRoute()));

  const request = controller.expectOne((r) => r.url === "/api/launches");
  expect(request.request.params.get("parent")).toBe("parent1");
  expect(request.request.params.get("parentNode")).toBe("call_summary");
  answer(request);
  controller.verify();

  return router.serializeUrl((await result) as UrlTree);
}

describe("childLaunchGuard", () => {
  it("opens the node's only Child Launch", async () => {
    const url = await redirect((request) => request.flush([{ _id: "child1" }]));

    expect(url).toBe("/launches/child1");
  });

  it("lists the Child Launches when the node started several", async () => {
    const url = await redirect((request) =>
      request.flush([{ _id: "child1" }, { _id: "child2" }]),
    );

    expect(url).toBe("/launches/parent1/nested?node=call_summary");
  });

  it("lists every nested launch when none recorded the node", async () => {
    const url = await redirect((request) => request.flush([]));

    expect(url).toBe("/launches/parent1/nested");
  });

  it("lists every nested launch when the lookup fails", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);

    const url = await redirect((request) =>
      request.flush("down", { status: 500, statusText: "Server Error" }),
    );

    expect(url).toBe("/launches/parent1/nested");
  });
});

describe("nestedLaunchesFilterResolver", () => {
  function nestedRoute(queryParams: Record<string, string>) {
    return {
      queryParamMap: convertToParamMap(queryParams),
      parent: { data: { launch: { _id: "parent1" } } },
    } as unknown as ActivatedRouteSnapshot;
  }

  it("filters the nested launches by the node", () => {
    const filter = nestedLaunchesFilterResolver(
      nestedRoute({ node: "call_summary" }),
    );

    expect(filter).toMatchObject({
      parent: "parent1",
      parentNode: "call_summary",
    });
  });

  it("lists all nested launches without a node", () => {
    const filter = nestedLaunchesFilterResolver(nestedRoute({}));

    expect(filter.parent).toBe("parent1");
    expect(filter.parentNode).toBeUndefined();
  });
});
