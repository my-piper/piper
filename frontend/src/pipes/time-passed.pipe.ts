import { Pipe, PipeTransform, inject } from "@angular/core";
import { formatDistance, Locale } from "date-fns";
import { DATE_LOCALE } from "src/providers/date-locale";

@Pipe({ name: "timePassed" })
export class TimePassedPipe implements PipeTransform {
  private readonly locale = inject<Locale>(DATE_LOCALE);

  transform(date: Date): string {
    return formatDistance(date, new Date(), {
      includeSeconds: false,
      addSuffix: true,
      locale: this.locale,
    });
  }
}
