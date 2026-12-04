import {
  ChangeDetectorRef,
  Component,
  Input,
  ChangeDetectionStrategy,
  output,
  input,
} from "@angular/core";
import { plainToInstance } from "class-transformer";
import { delay, finalize, map } from "rxjs";
import { LaunchArtefact } from "src/models/launch";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { toInstance, toPlain } from "src/utils/models";
import { ArtefactsFilter } from "./models";

@Component({
  selector: "app-artefacts",
  host: {
    "[attr.data-mode]": "mode()",
  },
  templateUrl: "./artefacts.component.html",
  styleUrls: ["./artefacts.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class ArtefactsComponent {
  private _filter!: ArtefactsFilter;

  progress: { loading: boolean } = {
    loading: false,
  };
  error: Error;

  readonly mode = input<"view" | "select">("view");

  artefacts: LaunchArtefact[] = [];

  /** Every use binds a filter; setting it loads the matching artefacts. */
  @Input()
  set filter(filter: Partial<ArtefactsFilter>) {
    this._filter = toInstance(filter, ArtefactsFilter);
    this.load();
  }

  get filter() {
    return this._filter;
  }

  readonly selected = output<string>();

  constructor(
    private http: HttpService,
    private cd: ChangeDetectorRef,
  ) {}

  private load() {
    this.progress.loading = true;
    this.cd.detectChanges();

    this.http
      .get("artefacts", toPlain(this.filter))
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.loading = false;
          this.cd.detectChanges();
        }),
        map((arr) =>
          (arr as object[]).map((e) => plainToInstance(LaunchArtefact, e)),
        ),
      )
      .subscribe({
        next: (artefacts) => {
          this.artefacts = artefacts;
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err.error),
      });
  }

  select(url: string) {
    this.selected.emit(url);
  }
}
