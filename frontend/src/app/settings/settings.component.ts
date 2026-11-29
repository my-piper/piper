import { ChangeDetectionStrategy, Component } from "@angular/core";
import { AuthSettingsComponent } from "./auth/auth-settings.component";

/** The admin Settings page: one section per area, starting with sign-in. */
@Component({
  selector: "app-settings",
  templateUrl: "./settings.component.html",
  styleUrls: ["./settings.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AuthSettingsComponent],
})
export class SettingsComponent {}
