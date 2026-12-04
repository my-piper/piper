/// <reference types="@angular/localize" />

import { provideZonelessChangeDetection } from "@angular/core";
import { platformBrowser } from "@angular/platform-browser";
import "reflect-metadata";
import { AppRoutingModule } from "src/app/app-routing.module";

platformBrowser()
  .bootstrapModule(AppRoutingModule, {
    applicationProviders: [provideZonelessChangeDetection()],
  })
  .catch((err) => console.error(err));
