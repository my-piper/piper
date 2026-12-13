import { Component } from "@angular/core";
import { AuthSettingsComponent } from "./auth/auth-settings.component";
import { LaunchSettingsComponent } from "./launches/launch-settings.component";

/** The admin Settings page: one section per area: sign-in, then Launches. */
@Component({
  selector: "app-settings",
  templateUrl: "./settings.component.html",
  styleUrls: ["./settings.component.scss"],
  imports: [AuthSettingsComponent, LaunchSettingsComponent],
})
export class SettingsComponent {}
