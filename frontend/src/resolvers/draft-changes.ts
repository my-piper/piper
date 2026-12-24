import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { map } from "rxjs";
import { DraftChanges } from "src/models/draft-changes";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";

/** What the Draft at the route's address of the routed Project changes. */
export const draftChangesResolver = ((route) => {
  const { id, prefix, slug } = route.params;
  return inject(HttpService)
    .get(
      ["projects", id, "draft-changes", ...(prefix ? [prefix] : []), slug].join(
        "/",
      ),
    )
    .pipe(map((json) => toInstance(json as object, DraftChanges)));
}) satisfies ResolveFn<DraftChanges>;
