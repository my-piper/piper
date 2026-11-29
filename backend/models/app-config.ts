import { Expose, Type } from "core-kit/packages/transform";
import assign from "lodash/assign";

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

  constructor(defs: Partial<AppConfig> = {}) {
    assign(this, defs);
  }
}
