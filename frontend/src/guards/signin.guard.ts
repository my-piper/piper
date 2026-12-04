import { inject } from "@angular/core";
import { CanActivateFn, Router } from "@angular/router";
import { AppConfig } from "src/models/app-config";
import { loginUrlTree } from "src/utils/login-redirect";

/** Anonymous users go to login, which returns them to the page afterwards. */
export const signinNeededGuard = ((_route, state) =>
  inject(AppConfig).authorization
    ? true
    : loginUrlTree(inject(Router), state.url)) satisfies CanActivateFn;
