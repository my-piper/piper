import { Injectable, signal } from "@angular/core";
import { diff } from "jsondiffpatch/with-text-diffs";
import assign from "lodash/assign";
import {
  BehaviorSubject,
  debounceTime,
  delay,
  map,
  mergeMap,
  of,
  Subject,
  tap,
} from "rxjs";
import { ConflictError, DataError } from "src/models/errors";
import { PatchProject, Project } from "src/models/project";
import { UI_DELAY } from "src/consts/ui";
import { createLogger, LogLevel } from "src/utils/logger";
import { LaunchValues } from "src/utils/launch-values";
import { toInstance, toPlain } from "src/utils/models";
import { HttpService } from "./http.service";

const logger = createLogger("project_manager", LogLevel.debug);

export type SaveStatus = "dirty" | "saving" | "saved" | "error";

/**
 * The project patch was refused because the project has a newer revision
 * on the server: another save, maybe by a Team member, came first (ADR 0012).
 */
export function isStaleRevision(error: unknown): boolean {
  return (
    error instanceof DataError &&
    error.message.startsWith("Version on sever is more fresh version")
  );
}

@Injectable({ providedIn: "root" })
export class ProjectManager {
  _project: Project | null = null;
  snapshots: {
    pipeline: object | null;
    launchRequest: object | null;
    environment: object | null;
  } = {
    pipeline: null,
    launchRequest: null,
    environment: null,
  };

  dirty = new Subject<object | null>();
  updates = new Subject<object | null>();

  private readonly editCount = signal(0);
  /**
   * Counts the changes made to the open project's models in place: every
   * `markDirty` and every `updates` (sanitized values, values the server
   * stored back). The models are class-transformer objects that views share
   * and edit in place, so an OnPush view that shows them reads this signal
   * to be refreshed (#687).
   */
  readonly edits = this.editCount.asReadonly();
  /** A model edit waits for `update`; layout-only changes don't set it. */
  private modelEdited = false;

  status = new BehaviorSubject<SaveStatus | null>(null);
  error = new BehaviorSubject<Error | null>(null);

  /** The last save failed because another project has the pipeline's name. */
  get titleTaken(): boolean {
    return (
      this.status.value === "error" && this.error.value instanceof ConflictError
    );
  }

  /** The last save failed because someone else saved the project first. */
  get stale(): boolean {
    return this.status.value === "error" && isStaleRevision(this.error.value);
  }

  /** Forgets the project and its unsaved edits, e.g. before reloading it. */
  discard() {
    this.project = null;
    this.status.next(null);
    this.error.next(null);
  }

  set project(project: Project) {
    this._project = project;
    this.resave = false;
    this.invalid = false;
    this.snapshots = {
      pipeline: null,
      launchRequest: null,
      environment: null,
    };

    if (project) {
      const { pipeline, launchRequest, environment } = project;
      this.snapshots = {
        pipeline: toPlain(pipeline),
        launchRequest: toPlain(launchRequest),
        environment: toPlain(environment),
      };
    }
  }

  get project() {
    return this._project;
  }

  lastUpdate = new Date();

  // Project whose PATCH is in flight; `status` can turn "dirty" meanwhile.
  private saving: Project | null = null;
  // A save was requested while that PATCH was in flight.
  private resave = false;
  // The last edit could not be sanitized; nothing is saved until one can.
  private invalid = false;

  constructor(private http: HttpService) {
    // An edit that can't be sanitized is reported, not thrown: a throw would
    // end the dirty pipe below and with it autosave for every project.
    const update = (initiator: object | null) => {
      if (!this.project) {
        return;
      }
      const { pipeline, launchRequest } = this.project;
      try {
        new LaunchValues(pipeline, launchRequest).sanitize();
      } catch (e) {
        console.error("Project update failed", e);
        this.invalid = true;
        this.error.next(e as Error);
        this.status.next("error");
        return;
      }
      this.invalid = false;
      // Sanitizing may have dropped values of an edit in place; a layout-only
      // change (scroll, zoom) has nothing to drop and refreshes no view.
      if (this.modelEdited) {
        this.modelEdited = false;
        this.editCount.update((count) => count + 1);
      }
      this.updates.next(initiator);
    };

    this.dirty
      .pipe(
        mergeMap((initiator) => {
          const diff = Date.now() - this.lastUpdate.getTime();
          this.lastUpdate = new Date();
          if (diff > 1000) {
            logger.debug("Immediate update");
            update(initiator);
          }
          return of(initiator);
        }),
        debounceTime(1000),
        tap((initiator) => {
          logger.debug("Delayed update");
          update(initiator);
        }),
        debounceTime(3000),
      )
      .subscribe(() => this.save());
  }

  kick() {
    this.save();
  }

  private save() {
    logger.debug("Save project");

    const { project } = this;
    if (!project || this.invalid) {
      return;
    }

    if (this.saving === project) {
      this.resave = true;
      return;
    }

    const snapshots = {};
    const update = new PatchProject();

    const { pipeline, launchRequest, environment } = project;

    if (pipeline) {
      const snapshot = toPlain(pipeline);
      const changes = diff(this.snapshots.pipeline, snapshot);
      if (changes) {
        assign(snapshots, { pipeline: snapshot });
        assign(update, { pipeline: changes });
      }
    }
    if (launchRequest) {
      const snapshot = toPlain(launchRequest);
      const changes = diff(this.snapshots.launchRequest, snapshot);
      if (changes) {
        assign(snapshots, { launchRequest: snapshot });
        assign(update, {
          launchRequest: changes,
        });
      }
    }
    if (environment) {
      const snapshot = toPlain(environment);
      const changes = diff(this.snapshots.environment, snapshot);
      if (changes) {
        assign(snapshots, { environment: snapshot });
        assign(update, {
          environment: changes,
        });
      }
    }

    if (Object.keys(update).length <= 0) {
      this.status.next("saved");
      return;
    }

    const { _id: id, revision } = project;
    this.saving = project;
    this.status.next("saving");
    this.http
      .patch(`projects/${id}/patch/${revision}`, update)
      .pipe(
        delay(UI_DELAY),
        map((json) => toInstance(json as object, Project)),
      )
      .subscribe({
        next: (saved) => {
          console.log(`Project saved with revision ${saved.revision}`);
          this.saving = null;
          if (this.project !== project) {
            return;
          }

          assign(project, { revision: saved.revision });
          assign(this.snapshots, snapshots);
          if (this.takeStored(project, saved)) {
            this.editCount.update((count) => count + 1);
            this.updates.next(null);
          }
          if (this.resave) {
            this.resave = false;
            this.save();
          } else if (this.status.value !== "dirty") {
            this.status.next("saved");
          }
        },
        error: (err) => {
          this.saving = null;
          if (this.project !== project) {
            return;
          }

          this.resave = false;
          this.status.next("error");
          this.error.next(err);
        },
      });
  }

  /**
   * Takes what the server stored for a save as the base of the next delta
   * (#638): the server trims the title and prunes the Environment to what the
   * pipeline declares. The pipeline and the Launch Request change only their
   * snapshots, since the open tabs hold them; the Environment is replaced only
   * if it wasn't edited while the save was in flight, otherwise that edit is
   * sent against the stored base next. Returns whether the project changed.
   */
  private takeStored(project: Project, saved: Project): boolean {
    let changed = false;

    if (saved.title !== undefined && saved.title !== project.title) {
      project.title = saved.title;
      changed = true;
    }
    if (saved.pipeline) {
      this.snapshots.pipeline = toPlain(saved.pipeline);
    }
    if (saved.launchRequest) {
      this.snapshots.launchRequest = toPlain(saved.launchRequest);
    }
    if (saved.environment) {
      const sent = this.snapshots.environment;
      const stored = toPlain(saved.environment);
      const edited = !!diff(sent, toPlain(project.environment));
      if (!edited && diff(sent, stored)) {
        project.environment = saved.environment;
        changed = true;
      }
      this.snapshots.environment = stored;
    }

    return changed;
  }

  markDirty(initiator: object = null) {
    this.modelEdited = true;
    this.editCount.update((count) => count + 1);
    this.markLayoutDirty(initiator);
  }

  /**
   * Saves where the canvas is scrolled and zoomed (the pipeline's `layout`
   * position): only the canvas shows it, so `edits` stays and the views of
   * the project aren't refreshed for each scroll.
   */
  markLayoutDirty(initiator: object = null) {
    // "dirty" first: an immediate update that fails reports "error" after it
    this.status.next("dirty");
    this.dirty.next(initiator);
  }
}
