import ajv from "app/ajv";
import SCHEMAS from "schemas/compiled.json" with { type: "json" };
import { DataError } from "types/errors";

const NAME = SCHEMAS.user.properties.name;
const MAX_LENGTH = NAME.maxLength;
const validateName = ajv.compile(NAME);

/**
 * The name trimmed and checked against the user schema; throws a DataError
 * when it is empty, too long or has control characters.
 */
export function toName(source: string): string {
  const name = (source ?? "").trim();
  if (!validateName(name)) {
    throw new DataError(
      "Name invalid",
      validateName.errors.map((e) => `name: ${e.message}`)
    );
  }
  return name;
}

/**
 * The name a new account starts with: the given one when it is a valid name,
 * otherwise the local part of the email, cut to the longest name.
 */
export function startingName(email: string, given?: string): string {
  const trimmed = given?.trim();
  if (trimmed && validateName(trimmed)) {
    return trimmed;
  }

  const [local] = email.split("@");
  const fallback = [...local]
    .filter((char) => !isControl(char))
    .slice(0, MAX_LENGTH)
    .join("")
    .trim();
  return fallback || "User";
}

function isControl(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return code <= 0x1f || code === 0x7f;
}
