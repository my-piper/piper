import { AbstractControl, ValidationErrors, Validators } from "@angular/forms";
import {
  maxLength,
  required,
  SchemaPath,
  validate,
} from "@angular/forms/signals";
import SCHEMAS from "src/schemas/compiled.json";

const { name: NAME } = SCHEMAS.user.properties;
const PATTERN = new RegExp(NAME.pattern, "u");

/** The longest display name the user schema allows. */
export const NAME_MAX_LENGTH = NAME.maxLength;

/**
 * Checks a display name, trimmed, against the pattern of the user schema: the
 * same rule the backend applies. An empty value is left to `required`; one of
 * only spaces is no name either. Returns the error's kind, or `null`.
 */
function checkDisplayName(
  value: string | null,
): "required" | "displayName" | null {
  const name = (value ?? "").trim();
  if (!name) {
    return value ? "required" : null;
  }
  return PATTERN.test(name) ? null : "displayName";
}

/** The Reactive Forms validator of a display name (`checkDisplayName`). */
export function displayNameValidator(
  control: AbstractControl<string | null>,
): ValidationErrors | null {
  const kind = checkDisplayName(control.value);
  return kind ? { [kind]: true } : null;
}

/** The validators of a display name field (Reactive Forms). */
export const NAME_VALIDATORS = [
  Validators.required,
  Validators.maxLength(NAME_MAX_LENGTH),
  displayNameValidator,
];

/**
 * The rules of a display name field (Signal Forms): the same checks as
 * `NAME_VALIDATORS`. Error kinds are `required`, `maxLength` and
 * `displayName`, the keys of `provideValidationErrors()`.
 */
export function displayNameRules(path: SchemaPath<string>) {
  required(path);
  maxLength(path, NAME_MAX_LENGTH);
  validate(path, ({ value }) => {
    const kind = checkDisplayName(value());
    return kind ? { kind } : null;
  });
}

/** How a user is shown: their display name, or `_id` while it is unset. */
export function userLabel(
  user: { _id?: string; name?: string } | null | undefined,
): string {
  return user?.name || user?._id || "";
}
