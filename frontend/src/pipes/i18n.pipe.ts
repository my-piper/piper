import { Pipe, PipeTransform } from "@angular/core";
import { getLabel } from "src/utils/i18n";

/** The English text of a Localized Text (`src/utils/i18n`). */
@Pipe({ name: "i18n" })
export class I18nPipe implements PipeTransform {
  transform(source: string | null | undefined): string {
    return getLabel(source);
  }
}
