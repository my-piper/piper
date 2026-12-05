/// <reference types="@angular/localize" />

import { bootstrapApplication } from "@angular/platform-browser";
import "reflect-metadata";
import { AppComponent } from "src/app/app.component";
import { appConfig } from "src/app/app.config";

bootstrapApplication(AppComponent, appConfig).catch((err) =>
  console.error(err),
);
