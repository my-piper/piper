const GROUP_NAMES = /<.*?>/g;

/**
 * The value of an input's enum option. An option is `value` or
 * `value|label`, and `<Name>` in it names a group; the same rule as
 * `choiceGroups` on the frontend.
 */
export function optionValue(option: string): string {
  const ungrouped = option.replace(GROUP_NAMES, "");
  const [value] = (ungrouped === option ? option : ungrouped.trim()).split("|");
  return value;
}
