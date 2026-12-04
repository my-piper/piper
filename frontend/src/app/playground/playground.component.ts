import { Component, ChangeDetectionStrategy } from "@angular/core";

@Component({
  selector: "app-playground",
  templateUrl: "./playground.component.html",
  styleUrls: ["./playground.component.scss"],
  // Stays Eager while a page below it, the Scheme tab's canvas editor, is
  // Eager (#687): an OnPush view that isn't dirty skips its routed children
  // (#711).
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class PlaygroundComponent {}
