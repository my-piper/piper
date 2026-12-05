import { routeObject } from "src/app/utils/route";
import {
  Component,
  OnInit,
  DestroyRef,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import {
  TuiDialogService,
  TuiButton,
  TuiIcon,
  TuiDropdown,
  TuiInput,
} from "@taiga-ui/core";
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
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { TuiButtonLoading } from "@taiga-ui/kit";
import { InspectDirective } from "../../directives/inspect";
import { WaIntersectionObserver } from "@ng-web-apis/intersection-observer";
import { ImageProxyPipe } from "src/pipes/image-proxy";
import { CanPipe } from "src/pipes/can";

@Component({
  selector: "app-assets",
  host: {
    "[attr.data-mode]": "mode()",
  },
  templateUrl: "./assets.component.html",
  styleUrls: ["./assets.component.scss"],
  imports: [
    ErrorDialogComponent,
    ReactiveFormsModule,
    TuiButton,
    TuiIcon,
    TuiButtonLoading,
    InspectDirective,
    ImageProxyPipe,
    CanPipe,
    TuiDropdown,
    TuiInput,
    WaIntersectionObserver,
  ],
})
export class AssetsComponent implements OnInit {
  private readonly dialogs = inject(TuiDialogService);
  private readonly destroyRef = inject(DestroyRef);

  userRole = UserRole;
  hostname = document.location.hostname;

  readonly error = signal<DisplayError | null>(null);
  readonly progress = {
    loading: signal(false),
    uploading: signal(false),
    // asset IDs being removed
    removing: signal(new Set<string>()),
  };

  /** The Project new uploads belong to; the Assets page has none. */
  readonly project = input<Project | undefined, unknown>(undefined, {
    transform: routeObject<Project>,
  });

  /** The assets to list, besides the typed folder; read on every load. */
  readonly filter = input<Partial<AssetsFilter>, unknown>(
    {},
    { transform: (filter) => routeObject<Partial<AssetsFilter>>(filter) ?? {} },
  );
  private readonly baseFilter = computed(() =>
    toInstance(this.filter(), AssetsFilter),
  );

  readonly folders = signal<string[]>([]);
  readonly assets = signal<Asset[]>([]);
  readonly chunk = signal<Asset[]>([]);
  /** Whether the folder list dropdown is open. */
  readonly foldersOpen = signal(false);

  readonly mode = input<"default" | "select">("default");

  readonly selected = output<Asset>();

  folderNameControl = this.fb.control<string>(null);
  folderControl = this.fb.control<string>(null);
  form = this.fb.group({
    folder: this.folderControl,
  });

  constructor(
    private http: HttpService,
    private signals: SignalsService,
    private fb: FormBuilder,
  ) {}

  ngOnInit() {
    this.signals.feed
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (event instanceof AssetImportedSignal) {
          const { asset } = event;
          this.assets.update((assets) => [asset, ...assets]);
        }
      });

    this.form.valueChanges
      .pipe(debounceTime(1000), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.load());

    this.loadFolders();
    this.load();
  }

  filterFolder(folder: string) {
    this.form.patchValue({ folder }, { emitEvent: false });
    this.load();

    this.foldersOpen.set(false);
  }

  clearFilter() {
    this.form.patchValue({ folder: null }, { emitEvent: false });
    this.load();
  }

  private loadFolders() {
    const filter = mapTo(
      {
        ...this.baseFilter(),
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
        next: (folders) => this.folders.set(folders),
        error: (err) => this.error.set(err),
      });
  }

  // not a resource: pages are appended by cursor, uploads and imports are
  // put in front, and the folder field reloads debounced
  private load(cursor?: string) {
    this.progress.loading.set(true);

    const filter = mapTo(
      {
        ...this.baseFilter(),
        ...this.form.getRawValue(),
        ...(cursor ? { cursor } : {}),
      },
      AssetsFilter,
    );

    this.http
      .get("assets", valuable(toPlain(filter)))
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.progress.loading.set(false)),
        map((arr) =>
          (arr as object[]).map((plain) => toInstance(plain, Asset)),
        ),
      )
      .subscribe({
        next: (assets) => {
          this.chunk.set(assets);
          // a load without a cursor starts the list over, e.g. for a folder
          this.assets.update((loaded) =>
            cursor ? [...loaded, ...assets] : assets,
          );
        },
        error: (err) => this.error.set(err),
      });
  }

  loadMore() {
    // an item without a cursor has no next page after it: loading again would start over
    const cursor = last(this.assets())?.cursor;
    if (cursor) {
      this.load(cursor);
    }
  }

  upload({ target }: Event) {
    this.progress.uploading.set(true);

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
        finalize(() => this.progress.uploading.set(false)),
        map((json) => toInstance(json as object, Asset)),
      )
      .subscribe({
        next: (asset) => {
          this.assets.update((assets) => [asset, ...assets]);

          this.selected.emit(asset);
        },
        error: (err) => this.error.set(err),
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
    const { removing } = this.progress;
    removing.update((ids) => new Set(ids).add(asset._id));

    this.http
      .delete(`assets/${asset._id}`)
      .pipe(
        delay(UI_DELAY),
        finalize(() =>
          removing.update((ids) => {
            const left = new Set(ids);
            left.delete(asset._id);
            return left;
          }),
        ),
      )
      .subscribe({
        next: () =>
          this.assets.update((assets) => assets.filter((a) => a !== asset)),
        error: (err) => this.error.set(err),
      });
  }

  select(asset: Asset) {
    this.selected.emit(asset);
  }
}
