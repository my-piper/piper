// the setting as a whole number of at least `min`; anything else, unset
// included, takes the fallback
export function intSetting(
  value: string | undefined,
  fallback: number,
  min = 1
): number {
  const text = value?.trim() ?? "";
  const parsed = Number(text);
  return text !== "" && Number.isInteger(parsed) && parsed >= min
    ? parsed
    : fallback;
}
