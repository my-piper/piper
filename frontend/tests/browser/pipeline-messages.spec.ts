import {
  LAUNCH_ID,
  launchPlain,
  pipelineMessagePlain,
} from "../fixtures/plain";
import { expect, test } from "./support/test";

test("loads a launch's messages page by page as the list scrolls", async ({
  page,
  open,
  api,
}) => {
  api.launches.set(LAUNCH_ID, launchPlain());
  // more than the page of 50 the messages page asks for
  api.pipelineMessages = Array.from({ length: 60 }, (_, i) => ({
    ...pipelineMessagePlain(),
    message: `Message ${i + 1}`,
    cursor: `cursor_${i + 1}`,
  }));
  const pages: URLSearchParams[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/pipeline-messages") {
      pages.push(url.searchParams);
    }
  });
  await open(`/en/launches/${LAUNCH_ID}/messages`);
  const messages = page.locator(
    "app-pipeline-messages > div:not([data-testid])",
  );
  await expect(messages).toHaveCount(50);

  await page.getByTestId("load-more").scrollIntoViewIfNeeded();

  await expect(messages).toHaveCount(60);
  await expect(messages.last()).toContainText("Message 60");
  await expect(page.getByTestId("load-more")).toHaveCount(0);
  expect(pages.map((query) => query.get("limit"))).toEqual(["50", "50"]);
  expect(pages.map((query) => query.get("cursor"))).toEqual([
    null,
    "cursor_50",
  ]);
});
