import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { plainToInstance } from "class-transformer";
import { map } from "rxjs";
import { Deploy } from "src/models/deploy";
import { HttpService } from "src/services/http.service";

export const deployResolver = ((route) => {
  const { prefix, slug } = route.params;
  return inject(HttpService)
    .get([...(prefix ? [prefix] : []), slug].join("/"))
    .pipe(map((json) => plainToInstance(Deploy, json)));
}) satisfies ResolveFn<Deploy>;
