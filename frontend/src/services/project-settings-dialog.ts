import { Injectable, signal } from "@angular/core";

/**
 * Whether the open Project's settings dialog is shown. The project page
 * provides its own and hosts the dialog; its tabs open it from here.
 */
@Injectable({ providedIn: "root" })
export class ProjectSettingsDialog {
  readonly open = signal(false);
}
