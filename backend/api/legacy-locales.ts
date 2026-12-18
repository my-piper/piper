import api from "app/api";
import { BASE_URL } from "consts/core";
import escapeRegExp from "lodash/escapeRegExp";

/**
 * The locale prefixes earlier builds served the app under: `/en/` until the
 * app moved to "/" (#955), the others until it became English-only.
 */
export const LEGACY_LOCALES = [
  "en",
  "ru",
  "de",
  "es",
  "pt-BR",
  "fr",
  "ja",
  "ko",
  "zh-CN",
  "zh-TW",
  "hi",
  "tr",
  "it",
];

const LEGACY_PREFIX = new RegExp(
  `^/(${LEGACY_LOCALES.map(escapeRegExp).join("|")})(?=[/?]|$)`,
  "i"
);

const ORIGIN = BASE_URL.replace(/\/+$/, "");

// Old links, bookmarks and stored URLs open the same page at "/", for good
// (ADR 0028): `/en/projects?x=1` → `/projects?x=1`, `/ru` → `/`.
api.get(LEGACY_PREFIX, (req, res) => {
  const rest = req.originalUrl
    .replace(LEGACY_PREFIX, "")
    // "/en//host" must not become the protocol-relative "//host"
    .replace(/^[/\\]+/, "");
  // on this site's public origin (the one the OAuth callbacks use), so the
  // target can never name another host
  res.redirect(301, `${ORIGIN}/${rest}`);
});
