import { ResolveFn } from "@angular/router";
import { Launch } from "src/models/launch";
import { PipelineMessagesFilter } from "src/models/pipeline-message";

export const launchMessagesFilterResolver = ((route) => {
  const { _id } = route.parent.data["launch"] as Launch;
  return new PipelineMessagesFilter({ launch: _id });
}) satisfies ResolveFn<PipelineMessagesFilter>;
