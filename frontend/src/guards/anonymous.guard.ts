import { inject } from "@angular/core";
import { CanActivateFn, Router } from "@angular/router";
import { AppConfig } from "src/models/app-config";

/** Pages for anonymous users only (login, sign-up): signed-in users go home. */
export const anonymousGuard = (() =>
  !inject(AppConfig).authorization
    ? true
    : inject(Router).createUrlTree(["/"])) satisfies CanActivateFn;
