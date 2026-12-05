import {
  Component,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
} from "@angular/core";
import {
  takeUntilDestroyed,
  toObservable,
  toSignal,
} from "@angular/core/rxjs-interop";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, NavigationEnd, Router } from "@angular/router";
import {
  TuiDialogService,
  TuiLoader,
  TuiButton,
  TuiIcon,
  TuiDropdown,
} from "@taiga-ui/core";
import { delay, filter, finalize, map, startWith } from "rxjs";
import { AssistantRequest, ChatMessage } from "src/models/assistant-answer";
import { Node } from "src/models/node";
import { NodeFlow } from "src/models/node-flow";
import { Project } from "src/models/project";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { UI_DELAY } from "src/consts/ui";
import { PipelineEditor } from "src/utils/pipeline-editor";
import { confirmDelete } from "src/utils/confirm-delete";
import { toInstance, toPlain } from "src/utils/models";
import { getMergedData } from "../utils/route";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { AutoScrollDirective } from "../../directives/auto-scroll";
import { TuiButtonLoading, TuiTextarea } from "@taiga-ui/kit";
import { HotKeyDirective } from "../../directives/hot-key.directive";
import { AsyncPipe } from "@angular/common";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { MarkdownPipe } from "src/pipes/markdown";

type ActiveNode = { id: string; node: Node } | undefined;

@Component({
  selector: "app-assistant",
  templateUrl: "./assistant.component.html",
  styleUrls: ["./assistant.component.scss"],
  imports: [
    ErrorDialogComponent,
    ReactiveFormsModule,
    AutoScrollDirective,
    TuiLoader,
    TuiButton,
    TuiButtonLoading,
    TuiIcon,
    HotKeyDirective,
    AsyncPipe,
    I18nPipe,
    MarkdownPipe,
    TuiDropdown,
    TuiTextarea,
  ],
})
export class AssistantComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogs = inject(TuiDialogService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly error = signal<Error | null>(null);
  readonly progress = {
    loading: signal(false),
    sending: signal(false),
    clearing: signal(false),
  };

  readonly project = input.required<Project>();
  /** The assistant's changes to the project's pipeline; each one is saved. */
  private editor!: PipelineEditor;
  /** The Node open in the editor's drawer, which questions are about. */
  readonly node = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      startWith(null),
      map(() => getMergedData(this.route.root)["node"] as ActiveNode),
    ),
    { requireSync: true },
  );
  readonly messages = signal<ChatMessage[]>([]);

  questionControl = this.fb.control<string>(null);
  form = this.fb.group({
    question: this.questionControl,
  });

  constructor(
    private projectManager: ProjectManager,
    private fb: FormBuilder,
    private http: HttpService,
  ) {
    // the editor is not a signal: it takes each routed project
    effect((onCleanup) => {
      const project = this.project();
      untracked(() => {
        this.editor = new PipelineEditor(
          project.pipeline,
          project.launchRequest,
        );
        const changes = this.editor.changed.subscribe(() =>
          this.projectManager.markDirty(),
        );
        onCleanup(() => changes.unsubscribe());
      });
    });
    // and its chat: messages the user adds to, which a resource doesn't model
    toObservable(this.project)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.load());
  }

  load() {
    this.progress.loading.set(true);

    this.http
      .get(`projects/${this.project()._id}/assistant/chat`)
      .pipe(
        finalize(() => this.progress.loading.set(false)),
        map((json) =>
          (json as object[]).map((j: object) => toInstance(j, ChatMessage)),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((messages) => this.messages.set(messages));
  }

  send() {
    this.questionControl.disable();
    const { question } = this.form.getRawValue();

    setTimeout(() => {
      this.messages.update((messages) => [
        ...messages,
        toInstance({ from: "user", message: question }, ChatMessage),
      ]);
      this.questionControl.setValue(null);
      this.questionControl.enable();
    }, 100);

    const request = toInstance(
      {
        activeNode: this.node()?.id,
        question,
      },
      AssistantRequest,
    );

    this.progress.sending.set(true);

    this.http
      .post(`projects/${this.project()._id}/assist`, toPlain(request))
      .pipe(
        finalize(() => this.progress.sending.set(false)),
        map((json) => toInstance(json as object, ChatMessage)),
      )
      .subscribe((message) => {
        this.messages.update((messages) => [...messages, message]);
        const { changes } = message;
        if (changes) {
          const { layout } = this.project().pipeline;
          const { editor } = this;

          for (const { action, catalog, data } of changes) {
            switch (action) {
              case "add_node_from_catalog": {
                this.http
                  .get(`nodes/${catalog.id}`)
                  .pipe(map((obj) => toInstance(obj as object, Node)))
                  .subscribe({
                    next: (node) =>
                      editor.addNode(node, {
                        at: {
                          x: layout.left + Math.random() * 400 + 100,
                          y: layout.top + Math.random() * 400 + 100,
                        },
                      }),
                    error: (err) => this.error.set(err),
                  });
                break;
              }
              case "add_node":
                editor.addNode(toInstance(data.json, Node), { id: data.id });
                break;
              case "replace_node":
                editor.replaceNode(data.id, toInstance(data.json, Node));
                break;
              case "remove_node":
                editor.removeNode(data.id);
                break;
              case "add_flow": {
                const { from, output, to, input, transformer } = toInstance(
                  data.json,
                  NodeFlow,
                );
                editor.connect(
                  { node: from, output },
                  { node: to, input },
                  transformer,
                );
                break;
              }
            }
          }
        }
      });
  }

  confirmClear() {
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_clear:Clear?`,
      $localize`:@@message.confirm_clear_assistant:Clear the whole assistant chat for this project?`,
      $localize`:@@action.clear:Clear`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.clear());
  }

  private clear() {
    this.progress.clearing.set(true);

    this.http
      .post(`projects/${this.project()._id}/assistant/clear`)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.progress.clearing.set(false)),
      )
      .subscribe(() => this.messages.set([]));
  }
}
