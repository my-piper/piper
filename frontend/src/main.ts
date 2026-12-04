/// <reference types="@angular/localize" />

import { provideZoneChangeDetection } from "@angular/core";
import { platformBrowser } from "@angular/platform-browser";
import "reflect-metadata";
import { AppRoutingModule } from "src/app/app-routing.module";

platformBrowser()
  .bootstrapModule(AppRoutingModule, {
    applicationProviders: [provideZoneChangeDetection()],
  })
  .catch((err) => console.error(err));
