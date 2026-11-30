import { Injectable } from "@angular/core";
import {
  ActivatedRouteSnapshot,
  CanActivate,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from "@angular/router";
import { AppConfig } from "src/models/app-config";
import { loginUrlTree } from "src/utils/login-redirect";

@Injectable({ providedIn: "root" })
export class SigninNeededGuard implements CanActivate {
  constructor(
    private config: AppConfig,
    private router: Router,
  ) {}

  canActivate(
    _route?: ActivatedRouteSnapshot,
    state?: RouterStateSnapshot,
  ): boolean | UrlTree {
    return this.config.authorization
      ? true
      : loginUrlTree(this.router, state?.url);
  }
}
