import { Component, input } from "@angular/core";
import { Params, RouterLink } from "@angular/router";
import { TuiItem } from "@taiga-ui/cdk";
import { TuiLink } from "@taiga-ui/core";
import { TuiBreadcrumbs } from "@taiga-ui/kit";

/** One link of a breadcrumb trail, before the current page. */
export type Crumb = {
  label: string;
  link: string | readonly unknown[];
  queryParams?: Params;
  /** Clips with an ellipsis when space runs out (a long title). */
  shrink?: boolean;
};

/**
 * The breadcrumbs a page puts in the app top bar (`TopbarService`): its
 * `crumbs` link back up, and the projected content is the current page (a
 * title, or the Project's inline name field). The trail gives way first at
 * the current page, which clips with an ellipsis.
 */
@Component({
  selector: "app-breadcrumbs",
  templateUrl: "./breadcrumbs.component.html",
  styleUrl: "./breadcrumbs.component.scss",
  imports: [RouterLink, TuiBreadcrumbs, TuiItem, TuiLink],
  host: {
    role: "navigation",
    "aria-label": "Breadcrumbs",
  },
})
export class BreadcrumbsComponent {
  readonly crumbs = input.required<readonly Crumb[]>();
}

/**
 * The trail above a Project: the Pipelines list, then its folder if it has
 * one. The folder link opens the list filtered to it.
 */
export function projectCrumbs(group: string | null | undefined): Crumb[] {
  const crumbs: Crumb[] = [
    {
      label: $localize`:@@link.pipelines:Pipelines`,
      link: "/projects",
      queryParams: { folder: null },
    },
  ];
  if (group) {
    crumbs.push({
      label: group,
      link: "/projects",
      queryParams: { folder: group },
    });
  }
  return crumbs;
}
