import { AbstractControl, ValidationErrors, Validators } from "@angular/forms";
import SCHEMAS from "src/schemas/compiled.json";

const { name: NAME } = SCHEMAS.user.properties;
const PATTERN = new RegExp(NAME.pattern, "u");

/** The longest display name the user schema allows. */
export const NAME_MAX_LENGTH = NAME.maxLength;

/**
 * Checks a display name, trimmed, against the pattern of the user schema: the
 * same rule the backend applies. An empty value is left to `required`; one of
 * only spaces is no name either.
 */
export function displayNameValidator(
  control: AbstractControl<string | null>,
): ValidationErrors | null {
  const value = control.value ?? "";
  const name = value.trim();
  if (!name) {
    return value ? { required: true } : null;
  }
  return PATTERN.test(name) ? null : { displayName: true };
}

/** The validators of a display name field. */
export const NAME_VALIDATORS = [
  Validators.required,
  Validators.maxLength(NAME_MAX_LENGTH),
  displayNameValidator,
];

/** How a user is shown: their display name, or `_id` while it is unset. */
export function userLabel(
  user: { _id?: string; name?: string } | null | undefined,
): string {
  return user?.name || user?._id || "";
}
