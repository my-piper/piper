import { ActivatedRouteSnapshot, ResolveFn } from "@angular/router";
import { Launch, LaunchesFilter } from "src/models/launch";
import { Project } from "src/models/project";
import { User, UserRole } from "src/models/user";

/** The launches of the parent's Project, Launch or Deploy, over `base`. */
function launchesFilter(
  route: ActivatedRouteSnapshot,
  base: Partial<LaunchesFilter> = {},
) {
  return new LaunchesFilter({
    ...base,
    ...(() => {
      const { _id } = (route.parent.data["project"] as Project) || {};
      return _id ? { project: _id } : {};
    })(),
    ...(() => {
      const { _id } = (route.parent.data["launch"] as Launch) || {};
      return _id ? { parent: _id } : {};
    })(),
    ...(() => {
      // launches/deploy/[:prefix/]:slug lists a Deploy's calls
      const slug = route.paramMap.get("slug");
      const prefix = route.paramMap.get("prefix");
      return slug ? { deploy: prefix ? `${prefix}/${slug}` : slug } : {};
    })(),
  });
}

export const launchesFilterResolver = ((route) =>
  launchesFilter(route)) satisfies ResolveFn<LaunchesFilter>;

/** The launches page lists top-level launches only. */
export const allLaunchesFilterResolver = ((route) =>
  launchesFilter(route, { parent: null })) satisfies ResolveFn<LaunchesFilter>;

export const nestedLaunchesFilterResolver = ((route) => {
  const node = route.queryParamMap.get("node");
  return new LaunchesFilter({
    ...(() => {
      const { _id } = (route.parent.data["launch"] as Launch) || {};
      return _id ? { parent: _id } : {};
    })(),
    ...(node && { parentNode: node }),
  });
}) satisfies ResolveFn<LaunchesFilter>;

export const projectPlaygroundLaunchesFilterResolver = ((route) =>
  new LaunchesFilter({
    ...(() => {
      const { _id, roles } = (route.parent.data["user"] as User) || {};
      return !!_id && roles?.includes(UserRole.admin)
        ? { launchedBy: _id }
        : {};
    })(),
    ...(() => {
      const { _id } = (route.parent.data["project"] as Project) || {};
      return _id ? { project: _id } : {};
    })(),
  })) satisfies ResolveFn<LaunchesFilter>;
