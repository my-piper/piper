import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { plainToInstance } from "class-transformer";
import mapValues from "lodash/mapValues";
import { parse } from "qs";
import { forkJoin, map, of } from "rxjs";
import { Launch } from "src/models/launch";
import { HttpService } from "src/services/http.service";

export const launchesResolver = ((route) => {
  const { launches: qs } = route.params;
  if (!qs) {
    return of(null);
  }
  const http = inject(HttpService);
  const ids = parse(qs.replace(/:/g, "="), { delimiter: "," });
  return forkJoin(
    mapValues(ids, (id) =>
      http
        .get(`launches/${id}`)
        .pipe(map((plain) => plainToInstance(Launch, plain as object))),
    ),
  );
}) satisfies ResolveFn<{ [key: string]: Launch } | null>;
