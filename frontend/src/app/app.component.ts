import { Component } from "@angular/core";
import { TuiRoot } from "@taiga-ui/core";
import { RouterOutlet } from "@angular/router";

@Component({
  selector: "app-root",
  templateUrl: "./app.component.html",
  styleUrls: ["./app.component.scss"],
  imports: [TuiRoot, RouterOutlet],
})
export class AppComponent {}
