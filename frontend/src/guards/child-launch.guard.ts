import { inject } from "@angular/core";
import { CanActivateFn, Router } from "@angular/router";
import { catchError, map, of } from "rxjs";
import { HttpService } from "src/services/http.service";

/**
 * `/launches/:id/child/:node` opens the Child Launch the node started: the
 * Launch itself when there is exactly one, else the parent's nested launches,
 * filtered by the node when it started several. Child Launches started before
 * Piper recorded their node aren't found by it and show unfiltered.
 */
export const childLaunchGuard = ((route) => {
  const router = inject(Router);
  const parent = route.parent.paramMap.get("id");
  const node = route.paramMap.get("node");
  const nested = (filtered: boolean) =>
    router.createUrlTree(
      ["/launches", parent, "nested"],
      filtered ? { queryParams: { node } } : {},
    );

  return inject(HttpService)
    .get("launches", { parent, parentNode: node })
    .pipe(
      map((plain) => {
        const children = plain as { _id: string }[];
        if (children.length === 1) {
          return router.createUrlTree(["/launches", children[0]._id]);
        }
        return nested(children.length > 1);
      }),
      catchError(() => of(nested(false))),
    );
}) satisfies CanActivateFn;
