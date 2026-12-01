import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  OnInit,
  Output,
} from "@angular/core";
import { FormBuilder } from "@angular/forms";
import { delay, finalize } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { AppError } from "src/models/errors";
import { HttpService } from "src/services/http.service";
import { MeManager } from "src/services/me.service";
import { NAME_VALIDATORS } from "src/utils/user-name";

/**
 * Changes the signed-in user's display name (`PATCH /api/me`), starting
 * from the current one; the name is trimmed before it is sent.
 */
@Component({
  selector: "app-change-name",
  templateUrl: "./change-name.component.html",
  styleUrls: ["./change-name.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class ChangeNameComponent implements OnInit {
  progress = { saving: false };
  error: AppError | null = null;

  @Output()
  changed = new EventEmitter<void>();

  form = this.fb.group({
    name: this.fb.control<string | null>(null, NAME_VALIDATORS),
  });

  constructor(
    private fb: FormBuilder,
    private http: HttpService,
    private me: MeManager,
    private cd: ChangeDetectorRef,
  ) {}

  ngOnInit() {
    this.form.setValue({ name: this.me.user?.name ?? null });
  }

  save() {
    this.form.markAllAsTouched();
    if (!this.form.valid) {
      return;
    }

    this.progress.saving = true;
    this.cd.detectChanges();

    const name = this.form.getRawValue().name.trim();
    this.http
      .patch("me", { name })
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.saving = false;
          this.cd.detectChanges();
        }),
      )
      .subscribe({
        next: () => this.changed.emit(),
        error: (err) => (this.error = err),
      });
  }
}
