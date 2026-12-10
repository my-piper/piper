import {
  Expose,
  IsEnum,
  IsNotEmpty,
  IsString,
  MaxLength,
} from "utils/transform";
import { ValidateIf } from "class-validator";
import assign from "lodash/assign";
import { TAG_COLORS, TagColorName } from "models/tag-color";

export class SetTagColor {
  // the tag's raw stored text
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  @Expose()
  tag: string;

  // null gives the tag back its automatic colour
  @ValidateIf((o: SetTagColor) => o.color !== null)
  @IsEnum(TAG_COLORS)
  @Expose()
  color: TagColorName | null;

  constructor(defs: Partial<SetTagColor> = {}) {
    assign(this, defs);
  }
}
