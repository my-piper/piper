import { Injectable, DOCUMENT, inject, signal } from "@angular/core";
import { THEME_KEY } from "src/consts/core";

export type ThemeMode = "dark" | "light" | "system";
export type Theme = "dark" | "light";

const THEME_MODES: ThemeMode[] = ["dark", "light", "system"];
const LIGHT_SCHEME_QUERY = "(prefers-color-scheme: light)";

type MonacoGlobal = { monaco?: { editor: { setTheme(theme: string): void } } };

export function monacoTheme(theme: Theme): string {
  return theme === "light" ? "vs" : "vs-dark";
}

// Editors are created without a theme option, so the global Monaco theme
// follows the document theme set before bootstrap (see index.html).
export function applyMonacoTheme(doc: Document = document) {
  const theme =
    doc.documentElement.dataset["theme"] === "light" ? "light" : "dark";
  (doc.defaultView as MonacoGlobal | null)?.monaco?.editor.setTheme(
    monacoTheme(theme),
  );
}

@Injectable({ providedIn: "root" })
export class ThemeManager {
  private readonly document = inject(DOCUMENT);

  private readonly modeState = signal<ThemeMode>(this.readMode());
  private readonly themeState = signal<Theme>(this.resolve(this.modeState()));

  /** The picked mode: a theme, or `system` to follow the color scheme. */
  readonly mode = this.modeState.asReadonly();
  /** The theme in effect, resolved from the mode. */
  readonly theme = this.themeState.asReadonly();

  private readonly media: MediaQueryList;

  constructor() {
    this.media = this.document.defaultView.matchMedia(LIGHT_SCHEME_QUERY);
    this.media.addEventListener("change", () => this.apply());
    this.apply();
  }

  setMode(mode: ThemeMode) {
    localStorage.setItem(THEME_KEY, mode);
    this.modeState.set(mode);
    this.apply();
  }

  private readMode(): ThemeMode {
    const mode = localStorage.getItem(THEME_KEY) as ThemeMode;
    return THEME_MODES.includes(mode) ? mode : "system";
  }

  private resolve(mode: ThemeMode): Theme {
    if (mode !== "system") {
      return mode;
    }
    return this.document.defaultView.matchMedia(LIGHT_SCHEME_QUERY).matches
      ? "light"
      : "dark";
  }

  private apply() {
    const theme = this.resolve(this.mode());
    this.document.documentElement.dataset["theme"] = theme;
    this.themeState.set(theme);
    applyMonacoTheme(this.document);
  }
}
