/**
 * The option with each `<Name>` of a group replaced by what `replace` makes
 * of its name; one pass, however many `<`.
 */
export function replaceGroups(
  option: string,
  replace: (name: string) => string
): string {
  let kept = "";
  let from = 0;
  for (;;) {
    const open = option.indexOf("<", from);
    const close = open < 0 ? -1 : option.indexOf(">", open);
    if (close < 0) {
      return kept + option.slice(from);
    }
    kept += option.slice(from, open) + replace(option.slice(open + 1, close));
    from = close + 1;
  }
}

/**
 * The value of an input's enum option. An option is `value` or
 * `value|label`, and `<Name>` in it names a group; the same rule as
 * `choiceGroups` on the frontend.
 */
export function optionValue(option: string): string {
  const ungrouped = replaceGroups(option, () => "");
  const [value] = (ungrouped === option ? option : ungrouped.trim()).split("|");
  return value;
}
