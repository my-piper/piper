import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { map } from "rxjs";
import { Deploy } from "src/models/deploy";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";

export const deployResolver = ((route) => {
  const { prefix, slug } = route.params;
  return inject(HttpService)
    .get([...(prefix ? [prefix] : []), slug].join("/"))
    .pipe(map((json) => toInstance(json as object, Deploy)));
}) satisfies ResolveFn<Deploy>;
