import { inject, Pipe, PipeTransform } from "@angular/core";
import { DomSanitizer, SafeHtml } from "@angular/platform-browser";
import * as marked from "marked";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { getLabel } from "src/utils/i18n";

/**
 * Markdown (a Localized Text) as HTML for `[innerHTML]`. Trusted by default;
 * `{ safe: false }` leaves the HTML to Angular's sanitizer, for text that
 * users write.
 */
@Pipe({ name: "markdown" })
export class MarkdownPipe implements PipeTransform {
  private readonly language = inject(CURRENT_LANGUAGE);
  private readonly sanitizer = inject(DomSanitizer);

  transform(
    markdown: string | null | undefined,
    { safe }: { safe: boolean } = { safe: true },
  ): SafeHtml | string {
    const parsed = marked.parse(
      getLabel(markdown ?? "", this.language),
    ) as string;
    return safe ? this.sanitizer.bypassSecurityTrustHtml(parsed) : parsed;
  }
}
