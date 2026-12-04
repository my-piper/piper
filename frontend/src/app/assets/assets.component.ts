import {
  ChangeDetectorRef,
  Component,
  EventEmitter,
  HostBinding,
  Input,
  OnInit,
  Output,
  ChangeDetectionStrategy,
  DestroyRef,
  inject,
  input,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder } from "@angular/forms";
import { TuiDialogService } from "@taiga-ui/core";
import { last } from "lodash";
import first from "lodash/first";
import { debounceTime, delay, finalize, map } from "rxjs";
import { Asset, AssetsFilter } from "src/models/assets";
import { DisplayError } from "src/models/errors";
import { Project } from "src/models/project";
import { AssetImportedSignal } from "src/models/signals/asset";
import { UserRole } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { SignalsService } from "src/services/signals.service";
import { UI_DELAY } from "src/consts/ui";
import { valuable } from "src/utils/assign";
import { confirmDelete } from "src/utils/confirm-delete";
import { mapTo, toInstance, toPlain } from "src/utils/models";

@Component({
  selector: "app-assets",
  templateUrl: "./assets.component.html",
  styleUrls: ["./assets.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class AssetsComponent implements OnInit {
  private readonly dialogs = inject(TuiDialogService);
  private readonly destroyRef = inject(DestroyRef);

  userRole = UserRole;
  hostname = document.location.hostname;

  private _filter!: AssetsFilter;

  error!: DisplayError;
  progress: {
    loading: boolean;
    uploading: boolean;
    removing: { [key: string]: boolean };
  } = {
    loading: false,
    uploading: false,
    removing: {},
  };

  readonly project = input.required<Project>();

  @Input()
  set filter(filter: Partial<AssetsFilter>) {
    this._filter = toInstance(filter, AssetsFilter);
    this.cd.detectChanges();
  }

  get filter() {
    return this._filter;
  }

  folders: string[] = [];
  assets: Asset[] = [];
  chunk: Asset[] = [];
  /** Whether the folder list dropdown is open. */
  foldersOpen = false;

  @HostBinding("attr.data-mode")
  @Input()
  mode: "default" | "select" = "default";

  @Output()
  selected = new EventEmitter<Asset>();

  folderNameControl = this.fb.control<string>(null);
  folderControl = this.fb.control<string>(null);
  form = this.fb.group({
    folder: this.folderControl,
  });

  constructor(
    private http: HttpService,
    private signals: SignalsService,
    private fb: FormBuilder,
    private cd: ChangeDetectorRef,
  ) {}

  ngOnInit() {
    this.signals.feed.subscribe((signal) => {
      if (signal instanceof AssetImportedSignal) {
        const { asset } = signal;
        this.assets.unshift(asset);
        this.cd.detectChanges();
      }
    });

    this.form.valueChanges
      .pipe(debounceTime(1000))
      .subscribe(() => this.load());

    this.loadFolders();
    this.load();
  }

  filterFolder(folder: string) {
    this.form.patchValue({ folder }, { emitEvent: false });
    this.load();

    this.foldersOpen = false;
  }

  clearFilter() {
    this.form.patchValue({ folder: null }, { emitEvent: false });
    this.load();
  }

  private loadFolders() {
    const filter = mapTo(
      {
        ...this.filter,
        ...this.form.getRawValue(),
      },
      AssetsFilter,
    );

    this.http
      .get("assets/folders", valuable(toPlain(filter)))
      .pipe(
        delay(UI_DELAY),
        map((arr) => arr as string[]),
      )
      .subscribe({
        next: (folders) => {
          this.folders = folders;
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
      });
  }

  private load(cursor?: string) {
    this.progress.loading = true;
    this.cd.detectChanges();

    const filter = mapTo(
      {
        ...this.filter,
        ...this.form.getRawValue(),
        ...(cursor ? { cursor } : {}),
      },
      AssetsFilter,
    );

    this.http
      .get("assets", valuable(toPlain(filter)))
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.loading = false;
          this.cd.detectChanges();
        }),
        map((arr) =>
          (arr as object[]).map((plain) => toInstance(plain, Asset)),
        ),
      )
      .subscribe({
        next: (assets) => {
          this.chunk = assets;
          this.assets.push(...assets);
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
      });
  }

  loadMore() {
    const asset = last(this.assets);
    if (asset) {
      this.load(asset.cursor);
    }
  }

  upload({ target }: Event) {
    this.progress.uploading = true;
    this.cd.detectChanges();

    const t = target as HTMLInputElement;
    const file = first(t.files);
    const formData = new FormData();
    const project = this.project();
    if (project) {
      formData.append("project", project._id);
    }

    const { folder } = this.form.getRawValue();
    if (folder) {
      formData.append("folder", folder);
    }
    formData.append("file", file);

    this.http
      .post("assets", formData)
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.uploading = false;
          this.cd.detectChanges();
        }),
        map((json) => toInstance(json as object, Asset)),
      )
      .subscribe({
        next: (asset) => {
          this.assets.unshift(asset);
          this.cd.detectChanges();

          this.selected.emit(asset);
        },
        error: (err) => (this.error = err),
      });
  }

  confirmRemove(asset: Asset) {
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_delete:Delete?`,
      $localize`:@@message.confirm_delete_asset:Delete this asset? Anything that links to its URL will stop loading it.`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.remove(asset));
  }

  private remove(asset: Asset) {
    this.progress.removing[asset._id] = true;
    this.cd.detectChanges();

    this.http
      .delete(`assets/${asset._id}`)
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.removing[asset._id] = false;
          this.cd.detectChanges();
        }),
      )
      .subscribe({
        next: () => {
          const index = this.assets.indexOf(asset);
          if (index !== -1) {
            this.assets.splice(index, 1);
          }
        },
        error: (err) => (this.error = err),
      });
  }

  select(asset: Asset) {
    this.selected.emit(asset);
  }
}
