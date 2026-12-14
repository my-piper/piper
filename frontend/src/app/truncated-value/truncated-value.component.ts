import { Component, computed, input } from "@angular/core";

const MB = 1024 * 1024;

/**
 * Says that an archived Launch did not keep a value over the archive's size
 * limit (ADR 0025), in place of the value.
 */
@Component({
  selector: "app-truncated-value",
  templateUrl: "./truncated-value.component.html",
  styleUrls: ["./truncated-value.component.scss"],
})
export class TruncatedValueComponent {
  /** The value's size in bytes. */
  readonly size = input.required<number>();

  readonly megabytes = computed(() => (this.size() / MB).toFixed(1));
}
