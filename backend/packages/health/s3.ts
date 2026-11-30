import { headBucket } from "app/s3";
import { Check } from "./probes";

export function s3BucketCheck(bucket: string): Check {
  return {
    name: "s3",
    run: () => headBucket(bucket),
  };
}
