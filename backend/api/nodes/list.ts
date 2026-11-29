import api from "app/api";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { listNodes } from "packages/nodes/list-nodes";
import { handle } from "utils/http";
import { NodesFilter } from "./models/nodes-filter";

api.get(
  "/api/nodes",
  handle(() => async ({ query }) => {
    const filter = toInstance(query, NodesFilter);
    await validate(filter);

    const { search } = filter;
    const accepts = (filter.accepts ?? "").split(",").filter(Boolean);

    return toPlain(await listNodes({ search, accepts }));
  })
);
