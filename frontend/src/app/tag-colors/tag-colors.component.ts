import { TitleCasePipe } from "@angular/common";
import { Component, computed, inject, input, signal } from "@angular/core";
import { TuiChip } from "@taiga-ui/kit";
import { TuiError, TuiHint, TuiIcon } from "@taiga-ui/core";
import {
  autoTagColor,
  TagColorDirective,
} from "src/directives/tag-color.directive";
import { DisplayError } from "src/models/errors";
import { TAG_COLORS, TagColorName } from "src/models/tag-color";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { TagColorsService } from "src/services/tag-colors.service";

/** One tag in the picker. */
export interface TagColorRow {
  /** The raw stored text. */
  tag: string;
  /** The colour set by hand, `null` for the automatic one. */
  color: TagColorName | null;
  /** The automatic colour, shown on the Automatic option. */
  auto: string | null;
}

/** The options of a row in order: Automatic, then the palette. */
const OPTIONS: readonly (TagColorName | null)[] = [null, ...TAG_COLORS];

const STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

/**
 * Lets an editor pick a palette colour for each tag, or give it back its
 * automatic colour (#842, #859). The colour applies to everyone. Each tag's
 * options are one radio group: one Tab stop, arrow keys move and pick.
 */
@Component({
  selector: "app-tag-colors",
  imports: [
    TitleCasePipe,
    TuiChip,
    TuiError,
    TuiHint,
    TuiIcon,
    TagColorDirective,
    I18nPipe,
  ],
  templateUrl: "./tag-colors.component.html",
  styleUrls: ["./tag-colors.component.scss"],
})
export class TagColorsComponent {
  private readonly tagColors = inject(TagColorsService);
  private readonly language = inject(CURRENT_LANGUAGE);

  /** The raw tags to colour. */
  readonly tags = input.required<string[]>();

  readonly palette = TAG_COLORS;
  readonly rows = computed<TagColorRow[]>(() => {
    const colors = this.tagColors.colors();
    return this.tags().map((tag) => ({
      tag,
      color: colors.get(tag) ?? null,
      auto: autoTagColor(tag, this.language),
    }));
  });
  /** Tag → the colour being saved for it. */
  readonly saving = signal<ReadonlyMap<string, TagColorName | null>>(new Map());
  readonly error = signal<string | null>(null);

  pick(tag: string, color: TagColorName | null) {
    const current = this.tagColors.colors().get(tag) ?? null;
    if (this.saving().has(tag) || current === color) {
      return;
    }
    this.saving.update((saving) => new Map(saving).set(tag, color));
    this.error.set(null);
    this.tagColors.set(tag, color).subscribe({
      next: () => this.done(tag),
      error: (err: DisplayError) => {
        this.done(tag);
        this.error.set(err?.message ?? String(err));
      },
    });
  }

  /** Arrow keys, Home and End move to an option and pick it. */
  move(event: KeyboardEvent, row: TagColorRow) {
    const last = OPTIONS.length - 1;
    const at = OPTIONS.indexOf(row.color);
    let next: number;
    if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = last;
    } else if (event.key in STEPS) {
      next = (at + STEPS[event.key] + OPTIONS.length) % OPTIONS.length;
    } else {
      return;
    }
    event.preventDefault();
    if (this.saving().has(row.tag)) {
      return;
    }

    const group = event.currentTarget as HTMLElement;
    group.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
    this.pick(row.tag, OPTIONS[next]);
  }

  private done(tag: string) {
    this.saving.update((saving) => {
      const next = new Map(saving);
      next.delete(tag);
      return next;
    });
  }
}
