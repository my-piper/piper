import api from "app/api";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { PatchProject } from "models/patch-project";
import { patchProject } from "packages/projects/patch-project";
import { checkLogged, handle } from "utils/http";

api.patch(
  "/api/projects/:_id/patch/:revision",
  handle(({ currentUser }) => async ({ params: { _id, revision }, body }) => {
    checkLogged(currentUser);

    const request = toInstance(body, PatchProject);
    await validate(request);

    const plain = toPlain(
      await patchProject(currentUser, _id, revision, request)
    );
    delete plain["_id"];
    delete plain["title"];
    delete plain["pipeline"];
    delete plain["launchRequest"];
    delete plain["environment"];

    return plain;
  })
);
