import { Expose, Transform, Type } from "class-transformer";
import { Deploy } from "./deploy";
import { DeployDraft } from "./deploy-draft";
import { objectTransformer } from "src/transformers/object";

/** One part of a Deploy Draft beside the same part of the current version. */
export class ChangedPart {
  @Expose()
  @Type(() => Boolean)
  changed!: boolean;

  @Expose()
  @Transform(objectTransformer)
  current!: object;

  @Expose()
  @Transform(objectTransformer)
  draft!: object;
}

/**
 * What a Deploy Draft changes against the current version at its address
 * (backend models/draft-changes.ts), without the layout of the canvas. Only
 * the Draft is set when nothing is deployed at the address.
 */
export class DraftChanges {
  @Expose()
  @Type(() => DeployDraft)
  draft!: DeployDraft;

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

  /** The names of the Secret Variables whose value differs. */
  @Expose()
  @Type(() => String)
  secrets?: string[];

  /** Whether nothing but the layout of the canvas differs. */
  @Expose()
  @Type(() => Boolean)
  layoutOnly?: boolean;

  /** The inputs callers must send once the Draft is published, unlike now. */
  @Expose()
  @Type(() => String)
  requiredInputs?: string[];
}
