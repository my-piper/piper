import { GroupListPipe } from "src/pipes/group-list";
import { Primitive } from "src/types/primitive";

export type Choice = { value: string; label: string };
export type ChoiceGroup = { name: string | null; choices: Choice[] };

/**
 * Turns an input's enum into the choices a user picks from. An option is
 * `value` or `value|label`, and `<Name>` in an option puts it in the group
 * Name; options without a group come first, and empty groups are dropped.
 */
export function choiceGroups(
  options: string[] | null | undefined,
  translate: (label: string) => string,
): ChoiceGroup[] {
  return new GroupListPipe()
    .transform(options ?? [])
    .map(({ name, options }) => ({
      name: name ? translate(name) : null,
      choices: options.map((option) => {
        const [value, label] = option.split("|");
        return { value, label: label ? translate(label) : value };
      }),
    }))
    .filter(({ choices }) => choices.length > 0);
}

/** The value of an option: what is left without its groups and label. */
export function optionValue(option: string): string {
  const [{ choices }] = choiceGroups([option], (label) => label);
  return choices[0].value;
}

/**
 * A stored value as the option value it stands for. The canvas used to store
 * the whole option (`auto|Auto`, #1099); any other value is returned as is.
 */
export function storedChoice(
  options: Primitive[] | null | undefined,
  value: Primitive,
): Primitive {
  return typeof value === "string" && options?.includes(value)
    ? optionValue(value)
    : value;
}
