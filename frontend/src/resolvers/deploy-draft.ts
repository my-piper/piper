import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { map } from "rxjs";
import { DeployDraft } from "src/models/deploy-draft";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";

/** The Draft at the route's address of the routed Project (`:id`). */
export const deployDraftResolver = ((route) => {
  const { id, prefix, slug } = route.params;
  return inject(HttpService)
    .get(
      ["projects", id, "drafts", ...(prefix ? [prefix] : []), slug].join("/"),
    )
    .pipe(map((json) => toInstance(json as object, DeployDraft)));
}) satisfies ResolveFn<DeployDraft>;
