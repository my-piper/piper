import { inject } from "@angular/core";
import { CanActivateFn, Router } from "@angular/router";

/** The first visit to a Project's playground shows its README. */
export const shouldCheckReadmeGuard = ((route) => {
  const { id } = route.params;
  const key = `readme-${id}`;
  const checked = localStorage.getItem(key);
  if (!checked) {
    localStorage.setItem(key, "x");
  }
  return checked ? true : inject(Router).createUrlTree(["play", id, "readme"]);
}) satisfies CanActivateFn;
