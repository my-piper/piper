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
import { DatePipe, NgTemplateOutlet, UpperCasePipe } from "@angular/common";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import {
  TuiDialogService,
  TuiButton,
  TuiIcon,
  TuiInput,
  TuiNotificationService,
  TuiFilterByInputPipe,
} from "@taiga-ui/core";
import {
  TuiButtonLoading,
  TuiChevron,
  TuiChip,
  TuiComboBox,
  TuiDataListWrapper,
  TuiSkeleton,
} from "@taiga-ui/kit";
import { last } from "lodash";
import {
  concatMap,
  debounce,
  delay,
  distinctUntilChanged,
  finalize,
  from,
  map,
  timer,
} from "rxjs";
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
import { InspectDirective } from "../../directives/inspect";
import { WaIntersectionObserver } from "@ng-web-apis/intersection-observer";
import { ImageProxyPipe } from "src/pipes/image-proxy";
import { CanPipe } from "src/pipes/can";
import { MockArrayPipe } from "src/pipes/mock-array.pipe";

/** How long typing in the folder field waits before it reloads. */
const FOLDER_DEBOUNCE = 300;

/** A file on its way up, shown as a placeholder card until it is stored. */
interface PendingUpload {
  id: number;
  name: string;
}

@Component({
  selector: "app-assets",
  host: {
    "[attr.data-mode]": "mode()",
    "[class.dragging]": "dragging()",
    "(dragover)": "dragOver($event)",
    "(dragleave)": "dragging.set(false)",
    "(drop)": "drop($event)",
  },
  templateUrl: "./assets.component.html",
  styleUrls: ["./assets.component.scss"],
  imports: [
    ReactiveFormsModule,
    DatePipe,
    NgTemplateOutlet,
    UpperCasePipe,
    TuiButton,
    TuiIcon,
    TuiButtonLoading,
    TuiChevron,
    TuiChip,
    TuiComboBox,
    TuiDataListWrapper,
    TuiFilterByInputPipe,
    TuiInput,
    TuiSkeleton,
    InspectDirective,
    ImageProxyPipe,
    CanPipe,
    MockArrayPipe,
    WaIntersectionObserver,
  ],
})
export class AssetsComponent implements OnInit {
  private readonly dialogs = inject(TuiDialogService);
  private readonly notifications = inject(TuiNotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly http = inject(HttpService);
  private readonly signals = inject(SignalsService);
  private readonly fb = inject(FormBuilder);

  userRole = UserRole;

  /** A load error; upload and delete errors are notifications. */
  readonly error = signal<DisplayError | null>(null);
  readonly progress = {
    loading: signal(false),
    // asset IDs being removed
    removing: signal(new Set<string>()),
  };
  /** Files being uploaded, one placeholder card each, newest first. */
  readonly pending = signal<PendingUpload[]>([]);
  /** Whether files are dragged over the page. */
  readonly dragging = signal(false);
  private uploadId = 0;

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
  /** Whether a load has finished at least once, so an empty list is real. */
  readonly loaded = signal(false);

  readonly mode = input<"default" | "select">("default");

  readonly selected = output<Asset>();

  folderControl = this.fb.control<string | null>(null);
  form = this.fb.group({
    folder: this.folderControl,
  });

  ngOnInit() {
    this.signals.feed
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (event instanceof AssetImportedSignal) {
          const { asset } = event;
          this.assets.update((assets) => [asset, ...assets]);
        }
      });

    // a folder picked from the list applies at once, typing waits a moment
    this.folderControl.valueChanges
      .pipe(
        debounce((folder) =>
          timer(this.folders().includes(folder) ? 0 : FOLDER_DEBOUNCE),
        ),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.load());

    this.loadFolders();
    this.load();
  }

  filterFolder(folder: string) {
    this.form.patchValue({ folder }, { emitEvent: false });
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
          this.error.set(null);
          this.loaded.set(true);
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

  pick({ target }: Event) {
    const input = target as HTMLInputElement;
    this.upload(Array.from(input.files ?? []));
    // the same file can be picked again
    input.value = "";
  }

  dragOver(event: DragEvent) {
    if (!event.dataTransfer?.types.includes("Files")) {
      return;
    }
    event.preventDefault();
    this.dragging.set(true);
  }

  drop(event: DragEvent) {
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length <= 0) {
      return;
    }
    event.preventDefault();
    this.dragging.set(false);
    this.upload(files);
  }

  /** Uploads one file after another; the picker selects the last one. */
  private upload(files: File[]) {
    const uploads = files.map((file) => ({
      file,
      pending: { id: ++this.uploadId, name: file.name },
    }));
    this.pending.update((pending) => [
      ...uploads.map(({ pending }) => pending).reverse(),
      ...pending,
    ]);
    const project = this.project();
    const { folder } = this.form.getRawValue();

    from(uploads)
      .pipe(
        concatMap(({ file, pending }) => {
          const formData = new FormData();
          if (project) {
            formData.append("project", project._id);
          }
          if (folder) {
            formData.append("folder", folder);
          }
          formData.append("file", file);

          return this.http.post("assets", formData).pipe(
            delay(UI_DELAY),
            map((json) => ({
              asset: toInstance(json as object, Asset),
              last: pending === last(uploads).pending,
            })),
            finalize(() =>
              this.pending.update((list) =>
                list.filter((p) => p.id !== pending.id),
              ),
            ),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ asset, last }) => {
          this.assets.update((assets) => [asset, ...assets]);

          if (last) {
            this.selected.emit(asset);
          }
        },
        error: (err: DisplayError) => {
          this.pending.set([]);
          this.notify(
            $localize`:@@message.asset_upload_failed:Upload failed`,
            err,
          );
        },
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
        error: (err: DisplayError) =>
          this.notify(
            $localize`:@@message.asset_delete_failed:Could not delete the asset`,
            err,
          ),
      });
  }

  private notify(label: string, err: DisplayError) {
    this.notifications
      .open(err.message, { label, appearance: "negative" })
      .subscribe();
  }

  select(asset: Asset) {
    this.selected.emit(asset);
  }

  play(video: HTMLVideoElement) {
    // a browser may refuse to play; the poster frame stays
    video.play().catch((): void => undefined);
  }

  stop(video: HTMLVideoElement) {
    video.pause();
  }
}
