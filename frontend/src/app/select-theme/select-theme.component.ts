import { Component, inject } from "@angular/core";
import { ThemeManager, ThemeMode } from "src/services/theme.service";
import { TuiSegmented } from "@taiga-ui/kit";

/**
 * Taiga colors follow the app's theme here too (`tuiTheme`): the header's
 * menu opens in a dropdown that inherits the navigation header's dark theme.
 */
@Component({
  selector: "app-select-theme",
  host: {
    "[attr.tuiTheme]": "themes.theme()",
  },
  templateUrl: "./select-theme.component.html",
  styleUrls: ["./select-theme.component.scss"],
  imports: [TuiSegmented],
})
export class SelectThemeComponent {
  readonly themes = inject(ThemeManager);
  readonly modes: ThemeMode[] = ["light", "dark", "system"];
}
