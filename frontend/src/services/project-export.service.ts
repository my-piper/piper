import { Injectable, inject } from "@angular/core";
import { map, Observable } from "rxjs";
import { ProjectsFilter } from "src/models/project";
import { HttpService } from "src/services/http.service";
import { toPlain } from "src/utils/models";
import { saveFile } from "src/utils/save-file";

/**
 * Downloads Projects as files Pipeline Import reads back: one Project as
 * `<title>.yaml`, or the Projects matching the list's filters as a zip.
 */
@Injectable({ providedIn: "root" })
export class ProjectExportService {
  private readonly http = inject(HttpService);

  exportProject(_id: string): Observable<void> {
    return this.http
      .download(`projects/${_id}/export`)
      .pipe(
        map(({ blob, fileName }) => saveFile(blob, fileName ?? `${_id}.yaml`)),
      );
  }

  exportProjects(filter: ProjectsFilter): Observable<void> {
    return this.http
      .download("projects/export", toPlain(filter))
      .pipe(
        map(({ blob, fileName }) =>
          saveFile(blob, fileName ?? "piper-projects.zip"),
        ),
      );
  }
}
