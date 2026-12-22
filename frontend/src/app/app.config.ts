import { APP_BASE_HREF } from "@angular/common";
import { provideHttpClient } from "@angular/common/http";
import {
  ApplicationConfig,
  DOCUMENT,
  EnvironmentProviders,
  importProvidersFrom,
  inject,
  provideAppInitializer,
  Provider,
  provideZonelessChangeDetection,
  signal,
} from "@angular/core";
import {
  provideRouter,
  withComponentInputBinding,
  withNavigationErrorHandler,
  withRouterConfig,
} from "@angular/router";
import {
  provideTaiga,
  tuiButtonOptionsProvider,
  tuiHintOptionsProvider,
  tuiIconsProvider,
  tuiTextfieldOptionsProvider,
} from "@taiga-ui/core";
import { NgHcaptchaModule } from "ng-hcaptcha";
import { provideMonacoEditor } from "ngx-monaco-editor-v2";
import { provideSocketIo } from "ngx-socket-io";
import { routes } from "src/app/app.routes";
import { PIPER_ICONS } from "src/icons";
import { AppConfig } from "src/models/app-config";
import { appConfigFactory } from "src/providers/app-config";
import { baseHrefFactory } from "src/providers/base-href";
import { handleNavigationError } from "src/providers/navigation-error";
import { ScrollTopListener } from "src/providers/scroll-top.listener";
import { provideValidationErrors } from "src/providers/validation-errors";
import { applyMonacoTheme, ThemeManager } from "src/services/theme.service";

/**
 * The app's providers without the router and change detection, which
 * component specs set up themselves (tests/helpers/editor.ts).
 */
export const appProviders: (Provider | EnvironmentProviders)[] = [
  provideTaiga(),
  tuiIconsProvider(PIPER_ICONS),
  // hints open centered below their anchor, as ui-kit popovers did (#230)
  tuiHintOptionsProvider({ direction: ["bottom", "top"] }),
  // compact defaults: m is 28px on the remapped scale in styles/sizes.scss
  tuiButtonOptionsProvider({ size: "m" }),
  tuiTextfieldOptionsProvider({ size: signal("m") }),
  provideValidationErrors(),
  provideMonacoEditor({ onMonacoLoad: () => applyMonacoTheme() }),
  provideSocketIo({
    url: "/",
    // LiveService connects once signed in, with the user token.
    options: { transports: ["websocket"], autoConnect: false },
  }),
  importProvidersFrom(NgHcaptchaModule.forRoot()),
  {
    provide: APP_BASE_HREF,
    useFactory: baseHrefFactory,
    deps: [DOCUMENT],
  },
  {
    provide: AppConfig,
    useFactory: appConfigFactory,
    deps: [],
  },
  // services that start listening when created
  provideAppInitializer(() => {
    inject(ScrollTopListener);
    inject(ThemeManager);
  }),
  provideHttpClient(),
];

/**
 * Router features shared with specs that route (tests/helpers/editor.ts).
 * Routed components take route params and resolved data, their own and their
 * parents', as inputs (#712). Query params stay on ActivatedRoute, and an
 * input whose key never appeared in the route keeps its value.
 */
export const routerFeatures = [
  withRouterConfig({ paramsInheritanceStrategy: "always" }),
  withComponentInputBinding({
    queryParams: false,
    unmatchedInputBehavior: "undefinedIfStale",
  }),
];

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideRouter(
      routes,
      ...routerFeatures,
      withNavigationErrorHandler(handleNavigationError),
    ),
    ...appProviders,
  ],
};
