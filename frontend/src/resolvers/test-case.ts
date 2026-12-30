import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { map } from "rxjs";
import { TestCase } from "src/models/test-case";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";

/** The Test Case `:case` of the routed Project (`:id`). */
export const testCaseResolver = ((route) => {
  const { id, case: testCase } = route.params;
  return inject(HttpService)
    .get(["projects", id, "test-cases", testCase].join("/"))
    .pipe(map((json) => toInstance(json as object, TestCase)));
}) satisfies ResolveFn<TestCase>;
