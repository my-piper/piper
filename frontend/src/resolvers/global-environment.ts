import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { map } from "rxjs";
import { Environment } from "src/models/environment";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";

/** Route data `environment`: the Global Environment, or `null` before any is saved. */
export const globalEnvironmentResolver = (() =>
  inject(HttpService)
    .get("environment")
    .pipe(
      map((plain) => (plain ? toInstance(plain as object, Environment) : null)),
    )) satisfies ResolveFn<Environment | null>;
