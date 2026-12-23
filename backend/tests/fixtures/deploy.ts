import { toInstance } from "utils/transform";
import { Deploy } from "models/deploy";
import { deployId } from "packages/deploy/address";

export type DeployFixture = {
  prefix?: string;
  slug?: string;
  title?: string;
  description?: string;
  inputs?: object;
  outputs?: object;
  strictInputs?: boolean;
};

/** A live Deploy read the way Piper reads one: plain JSON through the model. */
export function deployFixture({
  prefix,
  slug = "summarizer",
  title = "Summarizer",
  description,
  inputs = {},
  outputs = {},
  strictInputs,
}: DeployFixture = {}): Deploy {
  return toInstance(
    {
      _id: deployId({ prefix, slug }),
      prefix,
      slug,
      strictInputs,
      project: { _id: "project-1", title },
      pipeline: { name: "Pipeline", description, inputs, outputs },
    },
    Deploy
  );
}
