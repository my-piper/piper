import { Component, ChangeDetectionStrategy } from "@angular/core";
import { ThemeManager, ThemeMode } from "src/services/theme.service";

@Component({
  selector: "app-select-theme",
  host: {
    "[attr.tuiTheme]": "tuiTheme",
  },
  templateUrl: "./select-theme.component.html",
  styleUrls: ["./select-theme.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class SelectThemeComponent {
  modes: ThemeMode[] = ["light", "dark", "system"];

  constructor(public themes: ThemeManager) {}

  /**
   * Taiga colors follow the app's theme here too: the header's menu opens in
   * a dropdown that inherits the navigation header's dark theme.
   */
  get tuiTheme() {
    return this.themes.theme;
  }
}
