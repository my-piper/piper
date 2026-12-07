import { Location } from "@angular/common";
import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { Navigation, provideRouter, Router, UrlTree } from "@angular/router";
import { Observable } from "rxjs";
import { AUTHORIZATION_KEY } from "src/consts/core";
import { AppConfig } from "src/models/app-config";
import {
  ClientClosedRequestError,
  DataError,
  ForbiddenError,
  InternalError,
  NetworkError,
  NotFoundError,
  RequestTooLargeError,
  TooManyRequestsError,
} from "src/models/errors";
import { HttpService, StrictQueryCodec } from "src/services/http.service";
import {
  FAKE_TOKEN,
  provideTestConfig,
  seedAuthorization,
} from "../../helpers/config";
import {
  revisionConflict,
  schemaInvalid,
  userPlain,
} from "../../fixtures/plain";

function setup() {
  TestBed.configureTestingModule({
    providers: [
      provideTestConfig(),
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
    ],
  });
  return {
    http: TestBed.inject(HttpService),
    controller: TestBed.inject(HttpTestingController),
    config: TestBed.inject(AppConfig),
    router: TestBed.inject(Router),
  };
}

function capture(source: Observable<unknown>) {
  const result: {
    value?: unknown;
    error?: unknown;
  } = {};
  source.subscribe({
    next: (value) => (result.value = value),
    error: (error) => (result.error = error),
  });
  return result;
}

describe("HttpService", () => {
  describe("requests", () => {
    it("prefixes relative paths with the backend API and extracts the body", () => {
      const { http, controller } = setup();

      const result = capture(http.get("projects/p1"));
      const req = controller.expectOne("/api/projects/p1");
      req.flush({ _id: "p1" });

      expect(req.request.method).toBe("GET");
      expect(result.value).toEqual({ _id: "p1" });
      controller.verify();
    });

    it("keeps absolute URLs untouched", () => {
      const { http, controller } = setup();

      capture(http.get("https://deploy.piper.test/run"));
      const req = controller.expectOne("https://deploy.piper.test/run");
      req.flush({});

      expect(req.request.url).toBe("https://deploy.piper.test/run");
      controller.verify();
    });

    it("sends query parameters including numbers", () => {
      const { http, controller } = setup();

      capture(http.get("launches", { cursor: "c1", limit: 0 }));
      const req = controller.expectOne((r) => r.url === "/api/launches");
      req.flush([]);

      expect(req.request.params.get("cursor")).toBe("c1");
      expect(req.request.params.get("limit")).toBe("0");
      expect(req.request.urlWithParams).toBe("/api/launches?cursor=c1&limit=0");
      controller.verify();
    });

    it("percent-encodes query values that Angular's default codec leaves raw", () => {
      const { http, controller } = setup();
      const tag = "en=Computer Vision;ru=Компьютерное зрение";

      capture(http.get("projects", { tags: tag, search: "a+b&c,d" }));
      const req = controller.expectOne((r) => r.url === "/api/projects");
      req.flush([]);

      expect(req.request.params.get("tags")).toBe(tag);
      expect(req.request.urlWithParams).toBe(
        "/api/projects?tags=en%3DComputer%20Vision%3Bru%3D" +
          encodeURIComponent("Компьютерное зрение") +
          "&search=a%2Bb%26c%2Cd",
      );
      controller.verify();
    });

    it("decodes what the strict codec encodes", () => {
      const codec = new StrictQueryCodec();
      const key = "tag;=";
      const value = "en=Computer Vision;ru=Компьютерное зрение";

      const decoded = [
        codec.decodeKey(codec.encodeKey(key)),
        codec.decodeValue(codec.encodeValue(value)),
      ];

      expect(decoded).toEqual([key, value]);
    });

    it("adds the user token when authorized and custom headers", () => {
      seedAuthorization(userPlain("owner"));
      const { http, controller } = setup();

      capture(http.get("me", {}, { headers: { "x-extra": "1" } }));
      const req = controller.expectOne("/api/me");
      req.flush({});

      expect(req.request.headers.get("user-token")).toBe(FAKE_TOKEN);
      expect(req.request.headers.get("x-extra")).toBe("1");
      controller.verify();
    });

    it("sends no user token when anonymous", () => {
      const { http, controller } = setup();

      capture(http.get("me"));
      const req = controller.expectOne("/api/me");
      req.flush({});

      expect(req.request.headers.has("user-token")).toBe(false);
      controller.verify();
    });

    it("posts JSON bodies as JSON", () => {
      const { http, controller } = setup();

      const result = capture(http.post("login", { identity: "a" }));
      const req = controller.expectOne("/api/login");
      req.flush({ token: "t" });

      expect(req.request.method).toBe("POST");
      expect(req.request.body).toEqual({ identity: "a" });
      expect(req.request.detectContentTypeHeader()).toBe("application/json");
      expect(result.value).toEqual({ token: "t" });
      controller.verify();
    });

    it("sends string bodies as text and FormData without an explicit type", () => {
      const { http, controller } = setup();
      const form = new FormData();
      form.append("file", new Blob(["x"]), "a.txt");

      capture(http.put("projects/p1/readme", "# Readme"));
      capture(http.patch("assets", form));
      const text = controller.expectOne("/api/projects/p1/readme");
      const multipart = controller.expectOne("/api/assets");
      text.flush("ok");
      multipart.flush({});

      expect(text.request.method).toBe("PUT");
      expect(text.request.detectContentTypeHeader()).toBe("text/plain");
      expect(multipart.request.method).toBe("PATCH");
      expect(multipart.request.body).toBe(form);
      expect(multipart.request.detectContentTypeHeader()).toBeNull();
      expect(multipart.request.headers.has("Content-Type")).toBe(false);
      controller.verify();
    });

    it("supports DELETE and text responses", () => {
      const { http, controller } = setup();

      const removed = capture(http.delete("deploys/d1"));
      const text = capture(http.get("export", {}, { responseType: "text" }));
      const del = controller.expectOne("/api/deploys/d1");
      const exp = controller.expectOne("/api/export");
      del.flush(null);
      exp.flush("name: pipeline");

      expect(del.request.method).toBe("DELETE");
      expect(removed.value).toBeNull();
      expect(exp.request.responseType).toBe("text");
      expect(text.value).toBe("name: pipeline");
      controller.verify();
    });
  });

  describe("errors", () => {
    beforeEach(() => vi.spyOn(console, "error").mockReturnValue(undefined));

    function respondWithError(
      status: number,
      body: unknown = null,
      statusText = "Err",
    ) {
      const { http, controller, config, router } = setup();
      const navigate = vi.spyOn(router, "navigate").mockResolvedValue(true);
      const result = capture(http.get("projects/p1"));
      controller
        .expectOne("/api/projects/p1")
        .flush(body, { status, statusText });
      controller.verify();
      return { error: result.error as Error, config, navigate };
    }

    it("maps status 0 to NetworkError", () => {
      const { http, controller } = setup();

      const result = capture(http.get("me"));
      controller
        .expectOne("/api/me")
        .error(new ProgressEvent("error"), { status: 0 });

      expect(result.error).toBeInstanceOf(NetworkError);
      controller.verify();
    });

    it("maps a 400 text body (revision conflict) to DataError", () => {
      const conflict = revisionConflict("rev_9");

      const { error } = respondWithError(conflict.status, conflict.body);

      expect(error).toBeInstanceOf(DataError);
      expect(error.message).toBe(
        "Version on sever is more fresh version rev_9",
      );
    });

    it("maps a 400 object body to DataError with details", () => {
      const invalid = schemaInvalid();

      const { error } = respondWithError(invalid.status, invalid.body);

      expect(error).toBeInstanceOf(DataError);
      expect(error.message).toBe("Pipeline schema invalid");
      expect((error as DataError).details).toEqual(invalid.body.details);
    });

    it("on 401 clears authorization, opens login and completes without an error", () => {
      seedAuthorization(userPlain("owner"));
      const { http, controller, config, router } = setup();
      const navigate = vi
        .spyOn(router, "navigateByUrl")
        .mockResolvedValue(true);
      router.navigated = true;
      vi.spyOn(router, "url", "get").mockReturnValue("/environment");
      let completed = false;
      const result = capture(http.get("projects/p1"));
      http.get("me").subscribe({ complete: () => (completed = true) });

      controller.expectOne("/api/projects/p1").flush("You aren't logged", {
        status: 401,
        statusText: "Unauthorized",
      });
      controller.expectOne("/api/me").flush("You aren't logged", {
        status: 401,
        statusText: "Unauthorized",
      });
      controller.verify();

      expect(result).toEqual({});
      expect(completed).toBe(true);
      expect(config.authorization).toBeNull();
      expect(localStorage.getItem(AUTHORIZATION_KEY)).toBeNull();
      expect(navigate).toHaveBeenCalledTimes(2);
      expect(router.serializeUrl(navigate.mock.calls[0][0] as UrlTree)).toBe(
        "/login?returnUrl=%2Fenvironment",
      );
    });

    it("on 401 before the first navigation returns to the browser's page", () => {
      const { http, controller, router } = setup();
      const navigate = vi
        .spyOn(router, "navigateByUrl")
        .mockResolvedValue(true);
      vi.spyOn(TestBed.inject(Location), "path").mockReturnValue("/projects");
      capture(http.get("me"));

      controller.expectOne("/api/me").flush("You aren't logged", {
        status: 401,
        statusText: "Unauthorized",
      });

      expect(router.serializeUrl(navigate.mock.calls[0][0] as UrlTree)).toBe(
        "/login?returnUrl=%2Fprojects",
      );
    });

    it("on 401 while login is already opening keeps that navigation", () => {
      const { http, controller, router } = setup();
      const navigate = vi
        .spyOn(router, "navigateByUrl")
        .mockResolvedValue(true);
      vi.spyOn(router, "currentNavigation").mockReturnValue({
        extractedUrl: router.parseUrl("/login?returnUrl=%2Fprojects"),
      } as Navigation);
      capture(http.get("projects"));

      controller.expectOne("/api/projects").flush("You aren't logged", {
        status: 401,
        statusText: "Unauthorized",
      });

      expect(navigate).not.toHaveBeenCalled();
    });

    it("on 401 during a navigation returns to the page being opened", () => {
      const { http, controller, router } = setup();
      const navigate = vi
        .spyOn(router, "navigateByUrl")
        .mockResolvedValue(true);
      vi.spyOn(router, "currentNavigation").mockReturnValue({
        extractedUrl: router.parseUrl("/launches/l1"),
      } as Navigation);
      capture(http.get("launches/l1"));

      controller.expectOne("/api/launches/l1").flush("You aren't logged", {
        status: 401,
        statusText: "Unauthorized",
      });

      expect(router.serializeUrl(navigate.mock.calls[0][0] as UrlTree)).toBe(
        "/login?returnUrl=%2Flaunches%2Fl1",
      );
    });

    const mapped: [number, new (...args: never[]) => Error][] = [
      [404, NotFoundError],
      [413, RequestTooLargeError],
      [429, TooManyRequestsError],
      [499, ClientClosedRequestError],
      [500, InternalError],
    ];

    for (const [status, type] of mapped) {
      it(`maps ${status} to ${type.name}`, () => {
        const { error, navigate } = respondWithError(status, "message");

        expect(error).toBeInstanceOf(type);
        expect(navigate).not.toHaveBeenCalled();
      });
    }

    it("maps other 5xx to a service-offline InternalError", () => {
      const { error } = respondWithError(503, "<html>bad gateway</html>");

      expect(error).toBeInstanceOf(InternalError);
      expect(error.message).toBe(
        "SERVICE_OFFLINE|Our service temporarily unavailable",
      );
    });

    it("maps 403 to a ForbiddenError with the server message", () => {
      const { error } = respondWithError(403, "Forbidden for you");

      expect(error).toBeInstanceOf(ForbiddenError);
      expect(error.message).toBe("Forbidden for you");
    });

    it("maps an unmapped 4xx to a plain Error with the server message", () => {
      const { error } = respondWithError(418, "I'm a teapot");

      expect(error.constructor).toBe(Error);
      expect(error.message).toBe("I'm a teapot");
    });

    it("keeps authorization on non-401 errors", () => {
      seedAuthorization(userPlain("owner"));

      const { config } = respondWithError(500, "boom");

      expect(config.authorization.token).toBe(FAKE_TOKEN);
    });
  });
});

describe("HttpService downloads", () => {
  beforeEach(() => vi.spyOn(console, "error").mockReturnValue(undefined));

  it("answers the file and its name from Content-Disposition", () => {
    const { http, controller } = setup();

    const result = capture(http.download("projects/export", { search: "a" }));
    const req = controller.expectOne((r) => r.url === "/api/projects/export");
    req.flush(new Blob(["zip"]), {
      headers: {
        "Content-Disposition": 'attachment; filename="piper-projects.zip"',
      },
    });

    expect(req.request.responseType).toBe("blob");
    expect(req.request.params.get("search")).toBe("a");
    expect(result.value).toEqual({
      blob: expect.any(Blob),
      fileName: "piper-projects.zip",
    });
    controller.verify();
  });

  it("reads a JSON error body as the error other requests give", async () => {
    const { http, controller } = setup();

    const result = capture(http.download("projects/p1/export"));
    controller
      .expectOne("/api/projects/p1/export")
      .flush(new Blob([JSON.stringify(schemaInvalid().body)]), {
        status: 400,
        statusText: "Bad Request",
      });

    await vi.waitFor(() => expect(result.error).toBeInstanceOf(DataError));
    expect((result.error as DataError).message).toBe(
      schemaInvalid().body.message,
    );
  });

  it("reads a text error body as the error other requests give", async () => {
    const { http, controller } = setup();

    const result = capture(http.download("projects/p1/export"));
    controller
      .expectOne("/api/projects/p1/export")
      .flush(new Blob(["Project not found"]), {
        status: 404,
        statusText: "Not Found",
      });

    await vi.waitFor(() => expect(result.error).toBeInstanceOf(NotFoundError));
  });

  it("passes on a failure without a response body", () => {
    const { http, controller } = setup();

    const result = capture(http.download("projects/p1/export"));
    controller
      .expectOne("/api/projects/p1/export")
      .error(new ProgressEvent("error"), { status: 0 });

    expect(result.error).toBeInstanceOf(NetworkError);
  });
});
