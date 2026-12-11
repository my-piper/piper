import { computed, Directive, inject, input } from "@angular/core";
import { tuiAutoColor } from "@taiga-ui/kit";
import { Languages } from "src/enums/languages";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { TagColorsService } from "src/services/tag-colors.service";
import { getLabel } from "src/utils/i18n";

/** A tag's automatic colour, from its text, or `null` for an empty label. */
export function autoTagColor(tag: string, language: Languages): string | null {
  return tuiAutoColor(getLabel(tag, language) ?? "") || null;
}

/**
 * Colours a tag chip: by the colour an editor set for the tag, or else by
 * its text, so the same tag gets the same hue on every page. Give it the
 * tag's raw stored text. Use it on a `tuiChip` with `appearance="tag"`; the
 * tints themselves live in `src/styles/tags.scss`.
 */
@Directive({
  selector: "[appTagColor]",
  host: {
    "[style.--app-tag-color]": "color()",
    "[attr.data-tag-color]": "manual()",
    "[attr.data-selected]": "selected() || null",
  },
})
export class TagColorDirective {
  private readonly language = inject(CURRENT_LANGUAGE);
  private readonly tagColors = inject(TagColorsService);

  /** The tag's raw stored text, Localized Text included. */
  readonly appTagColor = input.required<string>();

  /** A selected tag is filled with its colour instead of tinted. */
  readonly selected = input(false);

  /** The palette colour set by hand, if any. */
  readonly manual = computed(
    () => this.tagColors.colors().get(this.appTagColor() ?? "") ?? null,
  );

  /** The automatic colour, from the tag's text, when none is set by hand. */
  readonly color = computed(() =>
    this.manual()
      ? null
      : autoTagColor(this.appTagColor() ?? "", this.language),
  );
}
