import api from "app/api";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { Request } from "express";
import { importAsset } from "packages/assets/import-asset";
import "reflect-metadata";
import { checkLogged, handle } from "utils/http";
import { ImportAsset } from "./models/import-asset";

api.post(
  "/api/assets/import",
  handle(({ currentUser }) => async ({ body }: Request) => {
    checkLogged(currentUser);

    const request = toInstance(body as object, ImportAsset);
    await validate(request);

    return toPlain(await importAsset(currentUser, request.url));
  })
);
