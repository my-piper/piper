import { Component } from "@angular/core";
import { TuiRoot } from "@taiga-ui/core";
import { RouterOutlet } from "@angular/router";
import { PageCrashComponent } from "src/app/page-crash/page-crash.component";

@Component({
  selector: "app-root",
  templateUrl: "./app.component.html",
  styleUrls: ["./app.component.scss"],
  imports: [TuiRoot, RouterOutlet, PageCrashComponent],
})
export class AppComponent {}
