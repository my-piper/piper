import type { Page } from "@playwright/test";
import { LAUNCH_ID, launchPlain, PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

interface Placed {
  text: string;
  x: number;
  baseline: number;
  size: string;
}

// Each text of the top bar's trail with its left edge, font size and text
// baseline: a zero-size inline-block appended to the element sits on it.
function trail(page: Page): Promise<Placed[]> {
  return page.evaluate(() => {
    const bar = document.querySelector(
      "[data-testid=app-topbar-page], [data-testid=app-crumbs]",
    );
    const texts = bar.querySelectorAll(
      "[data-testid=app-crumbs] b, a.crumb, .current > span:not(.name), tui-input-inline .t-before",
    );
    return Array.from(texts, (element) => {
      const probe = document.createElement("span");
      probe.style.cssText =
        "display: inline-block; inline-size: 0; block-size: 0";
      element.appendChild(probe);
      const baseline = probe.getBoundingClientRect().bottom;
      probe.remove();
      return {
        text: element.textContent.trim(),
        x: Math.round(element.getBoundingClientRect().left),
        baseline,
        size: getComputedStyle(element).fontSize,
      };
    });
  });
}

const pages = [
  ["the Project editor", `/en/projects/${PROJECT_A_ID}`, 2],
  ["the Playground", `/en/play/${PROJECT_A_ID}`, 2],
  ["a Launch", `/en/launches/${LAUNCH_ID}`, 4],
] as const;

for (const [name, url, count] of pages) {
  test(`sets the trail of ${name} on the section crumb's baseline`, async ({
    page,
    open,
    api,
  }) => {
    api.launches.set(LAUNCH_ID, launchPlain());
    await open("/en/projects");
    await expect(page.getByTestId("app-crumbs")).toHaveText("Pipelines");
    const [section] = await trail(page);

    await open(url);
    await expect(page.getByTestId("app-topbar-page")).toContainText(
      "Pipelines",
    );
    const texts = await trail(page);

    expect(texts).toHaveLength(count);
    expect(texts[0].text).toBe("Pipelines");
    expect(Math.abs(texts[0].x - section.x)).toBeLessThanOrEqual(1);
    for (const text of texts) {
      expect(text.size, `"${text.text}" is set in another size`).toBe(
        section.size,
      );
      expect(
        Math.abs(text.baseline - section.baseline),
        `"${text.text}" sits off the baseline`,
      ).toBeLessThanOrEqual(1);
    }
  });
}
