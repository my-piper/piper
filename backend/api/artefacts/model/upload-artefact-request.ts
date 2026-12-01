import { Expose, IsOptional, Type } from "utils/transform";

export class UploadArtefactRequest {
  @IsOptional()
  @Expose()
  @Type(() => Boolean)
  grayscale?: boolean;
}
