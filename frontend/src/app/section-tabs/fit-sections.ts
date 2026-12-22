/** Widths in the top bar's row of tabs, in pixels. */
export interface SectionWidths {
  /** What the row may take. */
  available: number;
  tabs: number[];
  /** Between two tabs, and before the "more" button. */
  gap: number;
  /** The "⋯" button. */
  more: number;
  /** The same button when it names the open section ("YAML ⌄"). */
  moreActive: number;
}

/**
 * How many of the first tabs fit beside the "more" button, or all of them
 * without it. `active` is the open section's index, -1 when it has no tab.
 */
export function fitSections(widths: SectionWidths, active: number): number {
  const { available, tabs, gap, more, moreActive } = widths;
  const total = (count: number) =>
    tabs.slice(0, count).reduce((sum, width) => sum + width + gap, 0);

  if (total(tabs.length) - gap <= available) {
    return tabs.length;
  }
  for (let count = tabs.length - 1; count > 0; count--) {
    const button = active >= count ? moreActive : more;
    if (total(count) + button <= available) {
      return count;
    }
  }
  return 0;
}
