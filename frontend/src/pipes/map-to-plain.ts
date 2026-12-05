import { Pipe, PipeTransform } from "@angular/core";
import { Primitive } from "src/types/primitive";

type Plain = { [key: string]: Primitive };

/**
 * A Map as a plain object. Impure, since Maps are changed in place; it returns
 * the previous object while the entries are the same, so the OnPush view it
 * feeds isn't refreshed on every check of the canvas (#687).
 */
@Pipe({
  name: "mapToPlain",
  // impure: the Maps it reads are edited in place; it returns the
  // previous object while the entries are the same
  pure: false,
})
export class MapToPlainPipe implements PipeTransform {
  private last: Plain | null = null;

  transform(map: Map<string, Primitive> | null): Plain | null {
    if (!map) {
      this.last = null;
      return null;
    }
    const plain: Plain = {};
    for (const [k, value] of map) {
      plain[k] = value;
    }
    if (!this.last || !sameEntries(this.last, plain)) {
      this.last = plain;
    }
    return this.last;
  }
}

function sameEntries(a: Plain, b: Plain): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => key in b && Object.is(a[key], b[key]))
  );
}
