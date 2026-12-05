import { Pipe, PipeTransform } from "@angular/core";

@Pipe({
  name: "includes",
  // impure: the arrays it reads are edited in place, such as the
  // pipeline's start nodes, so the same reference can hold new items
  pure: false,
})
export class IncludesPipe implements PipeTransform {
  transform(arr: unknown[], val: unknown): boolean {
    return (arr || []).includes(val);
  }
}
