import { Injectable, inject } from "@angular/core";
import { map, Observable } from "rxjs";
import { AppConfig } from "src/models/app-config";
import {
  AuthSettingsUpdate,
  AuthSettingsView,
  LaunchSettingsUpdate,
  LaunchSettingsView,
  SsoConnectionResult,
  SsoConnectionTest,
} from "src/models/settings";
import { HttpService } from "src/services/http.service";
import { toInstance, toPlain } from "src/utils/models";

type Feature = NonNullable<NonNullable<AppConfig["ui"]>["features"]>[number];

/** The features `PRERENDER` builds from the auth settings (backend/server.ts). */
const AUTH_FEATURES: Feature[] = ["password_auth", "signup", "oidc_auth"];

/** The admin Settings API (`/api/settings`, ADR 0014). */
@Injectable({ providedIn: "root" })
export class SettingsService {
  private readonly http = inject(HttpService);
  private readonly config = inject(AppConfig);

  getAuth(): Observable<AuthSettingsView> {
    return this.http
      .get("settings/auth")
      .pipe(map((json) => toInstance(json as object, AuthSettingsView)));
  }

  /** Saves the Authentication section and applies it to this page's features. */
  updateAuth(request: AuthSettingsUpdate): Observable<AuthSettingsView> {
    return this.http.put("settings/auth", toPlain(request)).pipe(
      map((json) => toInstance(json as object, AuthSettingsView)),
      map((settings) => {
        this.applyFeatures(settings);
        return settings;
      }),
    );
  }

  /** The Launches section; the counts are for the values given, if any. */
  getLaunches(
    asked: { keepDays?: number; keepTestRuns?: number } = {},
  ): Observable<LaunchSettingsView> {
    return this.http
      .get("settings/launches", asked)
      .pipe(map((json) => toInstance(json as object, LaunchSettingsView)));
  }

  updateLaunches(
    request: LaunchSettingsUpdate,
  ): Observable<LaunchSettingsView> {
    return this.http
      .put("settings/launches", toPlain(request))
      .pipe(map((json) => toInstance(json as object, LaunchSettingsView)));
  }

  testConnection(request: SsoConnectionTest): Observable<SsoConnectionResult> {
    return this.http
      .post("settings/auth/test-connection", toPlain(request))
      .pipe(map((json) => toInstance(json as object, SsoConnectionResult)));
  }

  /**
   * `PRERENDER` is built once per page load; keep this page's sign-in
   * features in line with what was just saved, like the next load would.
   */
  private applyFeatures({ password, signup, sso }: AuthSettingsView) {
    const ui = this.config.ui;
    if (!ui) {
      return;
    }
    const others = (ui.features ?? []).filter(
      (feature) => !AUTH_FEATURES.includes(feature),
    );
    ui.features = [
      ...(password ? (["password_auth"] as const) : []),
      ...(password && signup ? (["signup"] as const) : []),
      ...others,
      ...(sso.enabled ? (["oidc_auth"] as const) : []),
    ];
    ui.oidcLabel = sso.enabled ? sso.label : undefined;
  }
}
