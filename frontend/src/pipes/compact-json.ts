import { Pipe, PipeTransform } from "@angular/core";

/** A value as JSON on one line, without the indentation of the `json` pipe. */
@Pipe({ name: "compactJson" })
export class CompactJsonPipe implements PipeTransform {
  transform(value: unknown): string {
    return JSON.stringify(value) ?? "";
  }
}
