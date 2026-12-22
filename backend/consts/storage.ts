import "utils/env";

export const ASSETS_BUCKET_NAME = process.env["ASSETS_BUCKET_NAME"] || "assets";
export const ARTEFACTS_BUCKET_NAME =
  process.env["ARTEFACTS_BUCKET_NAME"] || "artefacts";
export const OUTPUTS_BUCKET_NAME =
  process.env["OUTPUTS_BUCKET_NAME"] || "outputs";
// where the files of failed Launches are copied (ADR 0036); null: they are not
export const FAILED_BUCKET_NAME = process.env["FAILED_BUCKET_NAME"] || null;
