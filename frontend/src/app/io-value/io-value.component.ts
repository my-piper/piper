import { Component, computed, input } from "@angular/core";
import { NodeInput, NodeOutput } from "src/models/node";
import { Primitive } from "src/types/primitive";

// Inputs carry `default`, outputs carry `format` and `language`; the template
// reads whichever is present and falls back to undefined otherwise.
type NodeIO = Pick<NodeInput | NodeOutput, "type"> &
  Partial<Pick<NodeInput, "default">> &
  Partial<Pick<NodeOutput, "format" | "language">>;

@Component({
  selector: "app-io-value",
  host: {
    "[attr.data-type]": "io()?.type",
  },
  templateUrl: "./io-value.component.html",
  styleUrls: ["./io-value.component.scss"],
  standalone: false,
})
export class IoValueComponent {
  readonly io = input<NodeIO>();

  readonly value = input<Primitive>();

  // image[] values travel as a "|"-joined string
  readonly joinedImages = computed(() => this.value() as string);
}
