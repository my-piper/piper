import { Injectable } from "@angular/core";
import {
  ActivatedRouteSnapshot,
  CanActivate,
  Router,
  UrlTree,
} from "@angular/router";
import { Observable, catchError, map, of } from "rxjs";
import { HttpService } from "src/services/http.service";

/**
 * `/launches/:id/child/:node` opens the Child Launch the node started: the
 * Launch itself when there is exactly one, else the parent's nested launches,
 * filtered by the node when it started several. Child Launches started before
 * Piper recorded their node aren't found by it and show unfiltered.
 */
@Injectable({ providedIn: "root" })
export class ChildLaunchGuard implements CanActivate {
  constructor(
    private http: HttpService,
    private router: Router,
  ) {}

  canActivate(route: ActivatedRouteSnapshot): Observable<UrlTree> {
    const parent = route.parent.paramMap.get("id");
    const node = route.paramMap.get("node");
    const nested = (filtered: boolean) =>
      this.router.createUrlTree(
        ["/launches", parent, "nested"],
        filtered ? { queryParams: { node } } : {},
      );

    return this.http.get("launches", { parent, parentNode: node }).pipe(
      map((plain) => {
        const children = plain as { _id: string }[];
        if (children.length === 1) {
          return this.router.createUrlTree(["/launches", children[0]._id]);
        }
        return nested(children.length > 1);
      }),
      catchError(() => of(nested(false))),
    );
  }
}
