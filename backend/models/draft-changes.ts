import { Expose, objectTransformer, Transform, Type } from "utils/transform";
import assign from "lodash/assign";
import { Deploy } from "./deploy";
import { DeployDraft } from "./deploy-draft";

/** One part of a Deploy Draft beside the same part of the current version. */
export class ChangedPart {
  @Expose()
  @Type(() => Boolean)
  changed!: boolean;

  @Expose()
  @Transform(objectTransformer)
  current!: object;

  // its keys come in the order `current` has them, new ones last
  @Expose()
  @Transform(objectTransformer)
  draft!: object;

  constructor(defs: Partial<ChangedPart> = {}) {
    assign(this, defs);
  }
}

/**
 * What a Deploy Draft changes against the current version at its address
 * (#1122). Without a current version there is only the Draft.
 */
export class DraftChanges {
  // without its Pipeline, launch request and Environment
  @Expose()
  @Type(() => DeployDraft)
  draft!: DeployDraft;

  // without its Pipeline, launch request and Environment
  @Expose()
  @Type(() => Deploy)
  current?: Deploy;

  @Expose()
  @Type(() => ChangedPart)
  pipeline?: ChangedPart;

  @Expose()
  @Type(() => ChangedPart)
  launchRequest?: ChangedPart;

  @Expose()
  @Type(() => ChangedPart)
  environment?: ChangedPart;

  // the names of the Secret Variables whose value differs, never the values
  @Expose()
  @Type(() => String)
  secrets?: string[];

  // whether nothing but the layout of the canvas differs
  @Expose()
  @Type(() => Boolean)
  layoutOnly?: boolean;

  // the inputs callers must send once the Draft is published and need not
  // send now (`strictInputs`, ADR 0037)
  @Expose()
  @Type(() => String)
  requiredInputs?: string[];

  constructor(defs: Partial<DraftChanges> = {}) {
    assign(this, defs);
  }
}
