import { Pipe, PipeTransform } from "@angular/core";

@Pipe({ name: "split" })
export class SplitPipe implements PipeTransform {
  transform(source: string, separator: string): string[] {
    return source?.split(separator) || [];
  }
}
