import { ActivatedRoute, Data } from "@angular/router";
import { TuiSizeL, TuiSizeS } from "@taiga-ui/core";

/**
 * A child route rendered inside its parent's `tuiDialog` names the dialog
 * through `data.dialogLabel` (#347): text, or a function of the route's data
 * (resolved data included) for titles that carry a name.
 */
export type DialogLabel = string | ((data: Data) => string);

export function dialogLabel(route: ActivatedRoute): string | undefined {
  const data = route.firstChild?.snapshot.data;
  const label = data?.["dialogLabel"] as DialogLabel | undefined;
  return typeof label === "function" ? label(data) : label;
}

/** The child route's `data.dialogSize`, overriding the host's `size`. */
export function dialogSize(
  route: ActivatedRoute,
): TuiSizeS | TuiSizeL | undefined {
  return route.firstChild?.snapshot.data?.["dialogSize"];
}

/** `prefix`, then `title` when there is one. */
export function titled(prefix: string, title: string | undefined): string {
  return title ? `${prefix}: ${title}` : prefix;
}
