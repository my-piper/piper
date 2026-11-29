import { provideHttpClient, withXhr } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { UsersFilter } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { toPlain } from "src/utils/models";
import { provideTestConfig } from "../../helpers/config";

function setup() {
  TestBed.configureTestingModule({
    providers: [
      provideTestConfig(),
      provideRouter([]),
      provideHttpClient(withXhr()),
      provideHttpClientTesting(),
    ],
  });
  return {
    http: TestBed.inject(HttpService),
    controller: TestBed.inject(HttpTestingController),
  };
}

describe("UsersFilter", () => {
  // backend/api/users/list.ts reads `search`, `cursor` and `ids` from the query
  it("sends the search and the cursor as GET /api/users reads them", () => {
    const { http, controller } = setup();
    const filter = new UsersFilter({
      search: "ann",
      cursor: "01JABCDEFGHJKMNPQRSTVWXYZ0",
    });

    http.get("users", toPlain(filter)).subscribe();
    const request = controller.expectOne(
      (r) => r.method === "GET" && r.url === "/api/users",
    );

    expect(request.request.params.get("search")).toBe("ann");
    expect(request.request.params.get("cursor")).toBe(
      "01JABCDEFGHJKMNPQRSTVWXYZ0",
    );
    expect(request.request.params.keys().sort()).toEqual(["cursor", "search"]);
    request.flush([]);
    controller.verify();
  });

  it("sends the IDs comma-separated", () => {
    const { http, controller } = setup();
    const filter = new UsersFilter({
      ids: ["user_owner", "user_admin"],
      search: "ann",
    });

    http.get("users", toPlain(filter)).subscribe();
    const request = controller.expectOne(
      (r) => r.method === "GET" && r.url === "/api/users",
    );

    expect(request.request.params.get("ids")).toBe("user_owner,user_admin");
    expect(request.request.params.get("search")).toBe("ann");
    expect(request.request.params.keys().sort()).toEqual(["ids", "search"]);
    request.flush([]);
    controller.verify();
  });
});
