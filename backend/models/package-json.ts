import {
  Expose,
  primitiveMapTransformer,
  Transform,
  Type,
} from "utils/transform";
import assign from "lodash/assign";

export class PackageJson {
  @Expose()
  @Type(() => String)
  name!: string;

  @Expose()
  @Type(() => String)
  version!: string;

  @Expose()
  @Transform(primitiveMapTransformer)
  dependencies!: Map<string, string>;

  constructor(defs: Partial<PackageJson> = {}) {
    assign(this, defs);
  }
}
