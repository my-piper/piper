import api from "app/api";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { Batch } from "models/batch";
import { addBatch } from "packages/batches/add-batch";
import { checkLogged, handle } from "utils/http";
import { AddBatchRequest } from "./models/add-batch-request";

api.post(
  "/api/batches",
  handle(({ currentUser }) => async (req) => {
    checkLogged(currentUser);

    const request = toInstance(req.body as object, AddBatchRequest);
    await validate(request);

    const { title } = request;
    return toPlain(await addBatch(currentUser, new Batch({ title })));
  })
);
