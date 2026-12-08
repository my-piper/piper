import { Component, input } from "@angular/core";
import { TuiButtonCopy } from "@taiga-ui/kit";

/**
 * A labelled block of code to paste elsewhere (a command, a config), with a
 * Copy button. `copyLabel` names what Copy copies, for screen readers.
 */
@Component({
  selector: "app-code-snippet",
  templateUrl: "./code-snippet.component.html",
  styleUrl: "./code-snippet.component.scss",
  imports: [TuiButtonCopy],
})
export class CodeSnippetComponent {
  readonly label = input.required<string>();
  readonly code = input.required<string>();
  readonly copyLabel = input.required<string>();
}
