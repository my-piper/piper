import { Injectable, inject, linkedSignal } from "@angular/core";
import { rxResource } from "@angular/core/rxjs-interop";
import { catchError, map, Observable, of, tap } from "rxjs";
import { TagColor, TagColorName } from "src/models/tag-color";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";

/**
 * The colours editors set by hand for Project/Pipeline tags
 * (`/api/projects/tags/colors`), loaded once per page load. A tag without
 * one keeps its automatic colour.
 */
@Injectable({ providedIn: "root" })
export class TagColorsService {
  private readonly http = inject(HttpService);

  private readonly loaded = rxResource({
    stream: () =>
      this.http.get("projects/tags/colors").pipe(
        map((arr) =>
          (arr as object[]).map((plain) => toInstance(plain, TagColor)),
        ),
        // without them every tag keeps its automatic colour
        catchError(() => of([] as TagColor[])),
      ),
  });

  /** Raw tag text → its colour; changed here as soon as an editor saves. */
  readonly colors = linkedSignal<Map<string, TagColorName>>(
    () =>
      new Map(
        (this.loaded.value() ?? [])
          .filter(({ color }) => !!color)
          .map(({ tag, color }) => [tag, color as TagColorName]),
      ),
  );

  /** Sets a tag's colour for everyone, or with `null` its automatic one. */
  set(tag: string, color: TagColorName | null): Observable<TagColor> {
    return this.http.put("projects/tags/colors", { tag, color }).pipe(
      map((json) => toInstance(json as object, TagColor)),
      tap(() =>
        this.colors.update((colors) => {
          const next = new Map(colors);
          if (color) {
            next.set(tag, color);
          } else {
            next.delete(tag);
          }
          return next;
        }),
      ),
    );
  }
}
