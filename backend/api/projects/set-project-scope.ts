import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { ProjectScopeRequest } from "models/project-scope";
import { saveProjectScope } from "packages/projects/project-scope";
import { DataError } from "types/errors";
import { handle } from "utils/http";

// saves the Project's concurrency Scope, or clears it with `scope: null`
// (ADR 0034); answers `{ scope }` as saved
api.post(
  "/api/projects/:_id/scope",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    // an explicit null clears the Scope; a body without one is a mistake
    if (body?.scope === undefined) {
      throw new DataError("scope is required: a Scope, or null to clear it");
    }
    const request = toInstance(body, ProjectScopeRequest);
    await validate(request);

    const scope = await saveProjectScope(
      currentUser,
      _id,
      request.scope ?? null
    );
    return { scope: scope ? toPlain(scope) : null };
  })
);
