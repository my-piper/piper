import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { plainToInstance } from "class-transformer";
import { map } from "rxjs";
import { Environment } from "src/models/environment";
import { HttpService } from "src/services/http.service";

/** Route data `environment`: the Global Environment, or `null` before any is saved. */
export const globalEnvironmentResolver = (() =>
  inject(HttpService)
    .get("environment")
    .pipe(
      map((plain) =>
        plain ? plainToInstance(Environment, plain as object) : null,
      ),
    )) satisfies ResolveFn<Environment | null>;
