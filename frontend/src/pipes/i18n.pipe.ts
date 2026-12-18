import { Pipe, PipeTransform } from "@angular/core";
import { getLabel, getLabels } from "src/utils/i18n";

@Pipe({ name: "i18n" })
export class I18nPipe implements PipeTransform {
  transform(source: string): string {
    return getLabel(source);
  }
}

@Pipe({ name: "labels" })
export class LabelsPipe implements PipeTransform {
  transform(source: string) {
    return getLabels(source);
  }
}
