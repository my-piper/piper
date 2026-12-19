import { DatePipe } from "@angular/common";
import { Component, computed, input, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Launch } from "src/models/launch";
import { I18nPipe } from "src/pipes/i18n.pipe";

/** A Launch's error as a row lists it. */
export type ErrorLine = {
  message: string;
  // the failed Node, when the Launch recorded it (#784)
  node?: string;
  // the failed Node's title in the Launch's pipeline, else its id
  nodeTitle?: string;
  // the Child Launch whose failure failed the Node
  child?: string;
};

/** The errors of a Launch, with their Nodes when it recorded them. */
export function errorLines(launch: Launch): ErrorLine[] {
  if (launch.failures?.length > 0) {
    return launch.failures.map(({ node, nodeTitle, message, child }) => ({
      node,
      nodeTitle: nodeTitle || node,
      message,
      child,
    }));
  }
  return (launch.errors ?? []).map((message) => ({ message }));
}

/**
 * A failed Launch: when and how it was started, and its errors with the
 * Nodes and Child Launches they came from (#784). A message shows two lines
 * until it is clicked.
 */
@Component({
  selector: "app-launch-error-row",
  templateUrl: "./launch-error-row.component.html",
  styleUrls: ["./launch-error-row.component.scss"],
  imports: [DatePipe, I18nPipe, RouterLink],
})
export class LaunchErrorRowComponent {
  readonly launch = input.required<Launch>();

  readonly lines = computed(() => errorLines(this.launch()));
  // the indexes of the messages shown whole
  readonly expanded = signal(new Set<number>());

  toggle(index: number) {
    this.expanded.update((indexes) => {
      const next = new Set(indexes);
      if (!next.delete(index)) {
        next.add(index);
      }
      return next;
    });
  }
}
