import axios from "axios";
import env from "utils/env";

export const GOOGLE_AUTH = env["GOOGLE_AUTH"] === "yes";
export const YANDEX_AUTH = env["YANDEX_AUTH"] === "yes";

/**
 * The footer HTML: APP_FOOTER as it is, or fetched when it is a URL. A
 * function, not a top-level await, so importing this module never reorders
 * the modules beside it (#653); the server awaits it once at startup.
 */
export async function loadAppFooter(): Promise<string> {
  const footer = env["APP_FOOTER"];
  const html = footer
    ? /^http/.test(footer)
      ? (await axios(footer)).data
      : footer
    : null;
  return html || `<div>Pipelines builder ${new Date().getFullYear()}</div>`;
}
