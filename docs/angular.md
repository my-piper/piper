# Angular in Piper: reactivity rules

The frontend runs on signals and zoneless change detection (epic #677): there
is no zone.js in the app. New and rewritten code follows these rules; old code
that still breaks them is backlog, not a reason to copy it. UI is still Taiga
UI (`docs/taiga-ui-notes.md`).

## Change detection

- **New components are OnPush.** In Angular 22 that is the default when
  `changeDetection` is omitted, so leave it out. Never add
  `ChangeDetectionStrategy.Eager`.
- **There is no zone.js.** The app is zoneless (#690). A value that changes in
  a `setTimeout`, a socket handler or a third-party callback must land in a
  signal, or the view won't update.
- **No new `markForCheck()`, `detectChanges()` or `NgZone`** unless a comment
  next to it says why a signal can't do the job.

## State

- **State is signals**: `signal`, `computed`, `linkedSignal` (derived state
  the user can still overwrite, e.g. a selection reset when the list changes).
- **`effect` sparingly**, only to push signal values into a non-signal API
  (an editor instance, `localStorage`, the canvas). Never use it to set another
  signal; that's `computed` or `linkedSignal`.
  A load a resource can't model (a list the user adds to) subscribes to
  `toObservable(input)`; a list paged by cursor uses a `CursorPager` (see
  Loading data).
- **RxJS is for event streams** (sockets, HTTP, debounced input, router
  events). Bridge to state with `toSignal` and back with `toObservable`.
- **No new `BehaviorSubject` for state, no new `| async` for state.**

```ts
readonly query = signal("");
readonly results = toSignal(
  toObservable(this.query).pipe(debounceTime(300), switchMap((q) => this.search(q))),
  { initialValue: [] },
);
readonly empty = computed(() => this.results().length === 0);
```

- **Models edited in place.** The open Project, its Pipeline, Nodes and
  Launch Request are class-transformer objects that the canvas, the drawers
  and dialogs change in place, which OnPush can't see. Whoever changes one
  calls `ProjectManager.markDirty()`, which counts it in the `edits` signal; a
  view that shows those models reads them through a `computed` that reads
  `edits()` first (`{ equal: () => false }`, see the canvas `NodeComponent`).
  The canvas scroll position and zoom are saved with `markLayoutDirty()`,
  which leaves `edits` alone so that panning doesn't refresh every view.
  A pure pipe over these models returns a value, not an Observable, and
  takes such a count as its last argument (the canvas passes `changes()`,
  the node drawer `edits()`), so that it runs again after an edit in place.
- **High-frequency events stay out of templates.** A host or template
  listener marks its view for check on every event. Listen to `mousemove`,
  `pointermove` and `wheel` with `addEventListener` (cleaned up with
  `DestroyRef`), only while a gesture runs if possible, and set a signal only
  when what is shown changes (see `DragMoveDirective`, `CanvasPanDirective`).

## Loading data

- **A component loads data with a resource**, not with `subscribe` plus a
  `loading` flag: `rxResource` (stream is an Observable), `resource` (loader
  is a Promise) or `httpResource`. The resource gives `value()`,
  `isLoading()`, `error()` and `reload()`, and reloads when `params` change.
- **Calls to the Piper API go through the existing services** (`HttpService`
  adds the `user-token` header, maps errors to `src/models/errors` and
  converts to models), so wrap them in `rxResource`. `httpResource` calls
  `HttpClient` directly and suits requests that need none of that.

```ts
readonly projectId = input.required<string>();
readonly project = rxResource({
  params: () => this.projectId(),
  stream: ({ params: id }) => this.projects.get(id),
});
```

```angular-html
@if (project.isLoading()) {
  <tui-loader />
} @else if (project.value(); as p) {
  <h1>{{ p.title }}</h1>
}
```

- **A list read page by page uses a `CursorPager`**
  (`src/utils/cursor-pager.ts`), not a resource: a resource replaces its
  value, and these lists grow with each page and with what the user adds or
  deletes. It follows ADR 0028: it sends `limit`, appends each page and stops
  after one shorter than `limit`. It holds `items` (a writable signal, so the
  component can put a created item in front or drop a deleted one),
  `loading`, `more` and `failed`; `reload()` reads the first page again and
  drops a pending request, `loadMore()` reads the next one. `onPage` gets each
  page (the projects page loads its stats there), `onError` a failed load.
  `cursorOf` names the cursor of an item when it isn't its `cursor` field:
  the Drafts page pages by `_id`.
  `<app-load-more [pager]="pager" />` after the list loads the next page once
  the end scrolls into view. A list that sockets or a poll also rewrite, or
  whose endpoint may answer a short page before the end (launches), keeps its
  own paging.

```ts
readonly pager = new CursorPager<User>({
  limit: PAGE_SIZE,
  fetch: (cursor, limit) => this.users.list({ cursor, limit }),
  onError: (err) => this.error.set(err),
});
readonly users = this.pager.items;

ngOnInit() {
  this.pager.reload();
}
```

## Routing

- **A route loads its component lazily**: `loadComponent: () =>
import("src/app/x/x.component").then((m) => m.XComponent)`, so each page
  is its own chunk (#865). Only the shell (`AppLayoutComponent`), the
  login page and the page for a failed load (`LoadFailedComponent`, #1095) are
  imported eagerly. Guards and resolvers stay eager; they are
  small. Code in the initial bundle (the shell, services, models, resolvers)
  imports single lodash functions (`lodash/merge`), not `lodash`.
- **A page that throws while it is created or rendered is replaced by an
  error** (`PageCrashComponent`, #1111), also when only a widget in it throws
  or it was open already. The `@boundary` blocks (a developer preview) around
  the outlets of the app, the layout and `app-routed-dialog` catch it; Taiga
  renders dialogs outside the layout, so its boundary doesn't cover them. A
  constructor that throws when the page is opened from another one goes to the
  router instead (`providers/navigation-error.ts`). Errors in event handlers,
  requests and timers are only logged.
- **A routed component takes route params and resolved data as inputs**
  (`withComponentInputBinding`, #712): `readonly project =
input.required<Project>()` instead of reading `ActivatedRoute`. Keys come
  from the route and every parent (`paramsInheritanceStrategy: "always"`), so
  any input named like a param or datum (`project`, `node`, `launch`,
  `filter`, `id`, …) is set by the router. Query params are not bound (read
  them from `ActivatedRoute`), and an input whose key never appeared keeps its
  value.
- A param and a resolved datum can share a key; the datum wins. Where a
  route has the param but no resolver, the input gets the param's text: guard
  it with a `transform` (the canvas `launches` input).
- `toObservable` of an input first emits after the first render. Code that
  must run before it (a form built from the routed project in `ngOnInit`)
  subscribes to `routeStream(signal)` (`src/app/utils/route.ts`), which emits
  the current value on subscribe, like `ActivatedRoute.data` did.

## Component API

| Instead of                       | Use                                                             |
| -------------------------------- | --------------------------------------------------------------- |
| `@Input()`                       | `input()`, `input.required()`                                   |
| `@Output()` + `EventEmitter`     | `output()`                                                      |
| `@Input()` + `@Output() xChange` | `model()`                                                       |
| `@ViewChild`, `@ContentChild`    | `viewChild()`, `contentChild()` (and `…Children()`)             |
| `@HostBinding`, `@HostListener`  | `host: { "[class.active]": "active()", "(click)": "toggle()" }` |
| constructor parameters           | `inject()`                                                      |
| `ngOnDestroy`                    | `takeUntilDestroyed()`, `DestroyRef.onDestroy()`                |
| `ngOnChanges`                    | `computed()`, `linkedSignal()` over the inputs                  |

Components, directives and pipes are standalone (the Angular 22 default; don't
write `standalone: true`) and list what their template uses in `imports`.
There are no NgModules (#691); app-wide providers go in `src/app/app.config.ts`.

## Templates

- Control flow is `@if`, `@for`, `@switch`, `@let` (already everywhere).
- `@for` tracks an object by its unique field (`track item.id`, `track
pair.key` over `| keyvalue`): models are often rebuilt into new instances,
  and tracking the object itself then draws every row again. Track a primitive
  by itself. Use `$index` only where position is the identity: placeholders,
  lists that may repeat a value, rows without an id. A FormArray whose rows
  have editable keys tracks the FormGroup itself. When kept rows are bound to
  form controls, update those controls' values instead of replacing them,
  because a kept row's directives stay bound to the old controls.
- `[class]`, `[class.x]`, `[style]`, `[style.x]` instead of `NgClass` and
  `NgStyle`.
- Read signals by calling them (`value()`); don't wrap them in methods or
  getters.

## Forms

Existing forms are Reactive forms (`FormBuilder`, `formControlName`); a form's
value that drives the view can be bridged with `toSignal(form.valueChanges)`.

A simple form that is rewritten may move to Signal Forms
(`@angular/forms/signals`), as the pilot `ChangeNameComponent` did (#688):

- `form(signal(model), rules, { submission: { action } })` on the component,
  `<form [formRoot]="form">` (sets `novalidate`, calls the action only when
  valid, marks all fields touched) and `[formField]="form.x"` on the
  `input[tuiInput]`. Read `form().submitting()` instead of a `saving` flag.
- `<tui-error [formField]="form.x" />` shows the first error once the field is
  touched. Keep `[invalid]="form.x().touched() && form.x().invalid()"` on
  `<tui-textfield>`, or its appearance stays valid.
- Error kinds are camelCase (`maxLength`, not `maxlength`) and the message
  gets the error itself as context; `provideValidationErrors()` has both keys.
  Custom rules are `validate(path, ({ value }) => ({ kind }) | null)`, shared
  as a rules function (`displayNameRules` next to `NAME_VALIDATORS`).
- `maxLength`/`required` also land on the native input as attributes, so the
  browser stops typing at the limit.
- The action is a Promise, but `HttpService` completes EMPTY after a 401
  (it signs out, #476): `firstValueFrom(..., { defaultValue })` and treat
  the default as "nothing happened", or a bare `firstValueFrom` rejects with
  `EmptyError` and the form shows an error dialog.
- The directives are standalone: the component imports them (and its Taiga
  controls) itself.

Forms built or rebuilt in code (`FormArray`, the node catalog/design/
environment tabs, the inputs tab) stay Reactive.
