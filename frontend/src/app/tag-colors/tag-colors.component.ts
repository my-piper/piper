import { Component, inject, input, signal } from "@angular/core";
import { TuiChip } from "@taiga-ui/kit";
import { TuiButton, TuiError } from "@taiga-ui/core";
import { TagColorDirective } from "src/directives/tag-color.directive";
import { DisplayError } from "src/models/errors";
import { TAG_COLORS, TagColorName } from "src/models/tag-color";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { TagColorsService } from "src/services/tag-colors.service";

/**
 * Lets an editor pick a palette colour for each tag, or give it back its
 * automatic colour (#842). The colour applies to everyone.
 */
@Component({
  selector: "app-tag-colors",
  imports: [TuiButton, TuiChip, TuiError, TagColorDirective, I18nPipe],
  templateUrl: "./tag-colors.component.html",
  styleUrls: ["./tag-colors.component.scss"],
})
export class TagColorsComponent {
  private readonly tagColors = inject(TagColorsService);

  /** The raw tags to colour. */
  readonly tags = input.required<string[]>();

  readonly palette = TAG_COLORS;
  readonly colors = this.tagColors.colors;
  /** The tag being saved. */
  readonly saving = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  pick(tag: string, color: TagColorName | null) {
    this.saving.set(tag);
    this.error.set(null);
    this.tagColors.set(tag, color).subscribe({
      next: () => this.saving.set(null),
      error: (err: DisplayError) => {
        this.saving.set(null);
        this.error.set(err?.message ?? String(err));
      },
    });
  }
}
