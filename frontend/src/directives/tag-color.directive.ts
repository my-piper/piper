import { Directive, Input, input } from "@angular/core";
import { tuiAutoColor } from "@taiga-ui/kit";

/**
 * Colours a tag chip by its text: the same tag gets the same hue on every
 * page. Use it on a `tuiChip` with `appearance="tag"`; the tints themselves
 * live in `src/styles/tags.scss`.
 */
@Directive({
  selector: "[appTagColor]",
  host: {
    "[style.--app-tag-color]": "color",
    "[attr.data-selected]": "selected() || null",
  },
})
export class TagColorDirective {
  @Input({ required: true })
  set appTagColor(tag: string) {
    this.color = tuiAutoColor(tag ?? "") || null;
  }

  /** A selected tag is filled with its colour instead of tinted. */
  readonly selected = input(false);

  color: string | null = null;
}
