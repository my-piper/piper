import {
  Expose,
  IsOptional,
  Transform,
  ValidateNested,
} from "core-kit/packages/transform";
import { Delta } from "jsondiffpatch/with-text-diffs";
import { objectTransformer } from "transformers/object";

// Each delta is kept as sent: jsondiffpatch applies it, no model describes it.
export class PatchProject {
  @IsOptional()
  @ValidateNested()
  @Expose()
  @Transform(objectTransformer)
  pipeline!: Delta;

  @IsOptional()
  @ValidateNested()
  @Expose()
  @Transform(objectTransformer)
  launchRequest!: Delta;

  @IsOptional()
  @ValidateNested()
  @Expose()
  @Transform(objectTransformer)
  environment!: Delta;
}
