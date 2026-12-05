import { Exclude, Expose, plainToInstance, Type } from "class-transformer";
import assign from "lodash/assign";
import { signal } from "@angular/core";
import { defer, Observable, startWith, Subject } from "rxjs";
import { AUTHORIZATION_KEY } from "src/consts/core";
import { toPlain } from "src/utils/models";
import { Authorization } from "./authorisation";

export class UiConfig {
  @Expose()
  @Type(() => String)
  features?: (
    | "password_auth"
    | "signup"
    | "google_auth"
    | "yandex_auth"
    | "oidc_auth"
  )[];

  @Expose()
  @Type(() => String)
  oidcLabel?: string;

  @Expose()
  @Type(() => String)
  appFooter?: string;

  constructor(defs: Partial<UiConfig> = {}) {
    assign(this, defs);
  }
}

export class AssistantConfig {
  @Expose()
  @Type(() => Boolean)
  active?: boolean;

  constructor(defs: Partial<AssistantConfig> = {}) {
    assign(this, defs);
  }
}

export class CaptchaConfig {
  @Expose()
  @Type(() => Boolean)
  required?: boolean;

  @Expose()
  @Type(() => String)
  key?: string;

  constructor(defs: Partial<CaptchaConfig> = {}) {
    assign(this, defs);
  }
}

export class AppConfig {
  @Expose()
  @Type(() => AssistantConfig)
  assistant?: AssistantConfig;

  @Expose()
  @Type(() => CaptchaConfig)
  captcha?: CaptchaConfig;

  @Expose()
  @Type(() => UiConfig)
  ui?: UiConfig;

  @Expose()
  @Type(() => String)
  baseUrl?: string;

  @Expose()
  @Type(() => String)
  siteUrl?: string;

  // runtime state, never copied by class-transformer (the factory converts
  // one AppConfig into another)
  @Exclude()
  private readonly signedIn = signal<Authorization | null>(
    (() => {
      const json = localStorage.getItem(AUTHORIZATION_KEY);
      return json ? plainToInstance(Authorization, JSON.parse(json)) : null;
    })(),
  );
  @Exclude()
  private readonly signIns = new Subject<Authorization | null>();

  /**
   * Each sign-in and sign-out as it happens, starting with the current
   * authorization: the services that react to it (MeManager, LiveService)
   * see every change at once.
   */
  @Exclude()
  readonly authorizationChanges: Observable<Authorization | null> = defer(() =>
    this.signIns.pipe(startWith(this.signedIn())),
  );

  /** Stores the authorization (null signs out) and announces the change. */
  set authorization(authorization: Authorization | null) {
    if (authorization) {
      localStorage.setItem(
        AUTHORIZATION_KEY,
        JSON.stringify(toPlain(authorization)),
      );
    } else {
      localStorage.removeItem(AUTHORIZATION_KEY);
    }

    this.signedIn.set(authorization);
    this.signIns.next(authorization);
  }

  /** The current authorization; a signal read, so `computed` follows it. */
  get authorization() {
    return this.signedIn();
  }
}
