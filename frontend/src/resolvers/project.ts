import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";
import { map, tap } from "rxjs";
import { Project } from "src/models/project";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { toInstance } from "src/utils/models";

/** Loads the Project and makes it the one the Project Manager saves. */
export const projectResolver = ((route) => {
  const { id } = route.params;
  const projectManager = inject(ProjectManager);

  console.log("Resolve project", id);

  return inject(HttpService)
    .get(`projects/${id}`)
    .pipe(
      map((json) => toInstance(json as object, Project)),
      tap((project) => (projectManager.project = project)),
    );
}) satisfies ResolveFn<Project>;
