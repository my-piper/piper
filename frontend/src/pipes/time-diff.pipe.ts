import { Pipe, PipeTransform, inject } from "@angular/core";
import {
  differenceInHours,
  differenceInMinutes,
  differenceInSeconds,
  Locale,
} from "date-fns";
import { DATE_LOCALE } from "src/providers/date-locale";

@Pipe({
  name: "timeDiff",
  // impure: the difference grows with the current time
  pure: false,
})
export class TimeDiffPipe implements PipeTransform {
  private readonly locale = inject<Locale>(DATE_LOCALE);

  transform(date: Date, base: "s" | "m" | "h" = "s"): number {
    switch (base) {
      case "s":
        return differenceInSeconds(new Date(), date);
      case "m":
        return differenceInMinutes(new Date(), date);
      case "h":
        return differenceInHours(new Date(), date);
    }
  }
}
