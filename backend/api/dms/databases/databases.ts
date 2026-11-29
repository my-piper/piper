import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { Request } from "express";
import { listDatabases } from "packages/dms/list-databases";
import { handle } from "utils/http";

api.get(
  "/api/dms/databases",
  handle(() => async (_req: Request) => {
    return toPlain(await listDatabases());
  })
);
