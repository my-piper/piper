import { PIXEL } from "../fixtures/launch-results";
import {
  LAUNCH_ID,
  launchPlain,
  PROJECT_A_ID,
  testCasePlain,
  USER_IDS,
} from "../fixtures/plain";
import { expect, test } from "./support/test";

const IMAGE = {
  format: "png",
  url: PIXEL,
  width: 640,
  height: 480,
};

test("lists launches as cards that preview their media and open the outputs", async ({
  page,
  open,
  api,
}) => {
  api.launches.set(LAUNCH_ID, {
    ...launchPlain(),
    status: "done",
    outputs: {
      image: { _id: "image", title: "Image", type: "image", data: IMAGE },
    },
  });
  api.launches.set("launch_video", {
    ...launchPlain(),
    _id: "launch_video",
    status: "done",
    outputs: {
      video: {
        _id: "video",
        title: "Video",
        type: "video",
        data: {
          format: "mp4",
          url: `${PIXEL}#video`,
          poster: `${PIXEL}#poster`,
          width: 1280,
          height: 720,
        },
      },
    },
  });
  api.launches.set("launch_failed", {
    ...launchPlain(),
    _id: "launch_failed",
    status: "error",
    outputs: {},
    errors: ["Boom"],
  });

  // Cards load previews through the image proxy (pipes/image-proxy).
  await page.route("**/xyz/**", (route) =>
    route.fulfill({
      contentType: "image/png",
      body: Buffer.from(PIXEL.split(",")[1], "base64"),
    }),
  );

  await open("/launches");

  const cards = page.getByTestId("launches-cards").locator(".card");
  await expect(cards).toHaveCount(3);
  await expect(page.locator("app-launches table")).toHaveCount(0);
  await expect(cards.getByTestId("launch-status")).toHaveText([
    "Failed",
    "Done",
    "Done",
  ]);
  await expect(cards.nth(0).getByTestId("no-outputs")).toHaveText("No outputs");
  await expect(cards.nth(1).getByTestId("video-badge")).toBeVisible();
  const preview = cards.nth(2).locator(".results[data-type=image] img");
  await expect(preview).toHaveCount(1);
  // Cards further down the page load their previews once scrolled to (#940).
  await expect(preview).toHaveAttribute("loading", "lazy");

  await cards.nth(2).getByRole("link", { name: "Image" }).click();

  await expect(page).toHaveURL(
    new RegExp(`/launches/outputs/${LAUNCH_ID}\\?id=image&index=0$`),
  );
  const dialog = page.locator("tui-dialog");
  await expect(dialog.locator("header h2")).toHaveText("Launch outputs");
  const full = dialog.locator(
    "app-launch-outputs[data-mode=full] .results img",
  );
  await expect(full).toHaveAttribute("src", IMAGE.url);
  await expect(full).not.toHaveAttribute("loading", /.*/);

  await dialog.locator("button[tuiButtonX]").click();

  await expect(page).toHaveURL(/\/launches$/);
  await expect(dialog).toHaveCount(0);
});

test("opens and deletes a launch from the buttons on its card", async ({
  page,
  open,
  api,
}) => {
  // ended: a running launch can't be deleted until it is interrupted
  const owned = {
    launchedBy: { _id: USER_IDS.owner },
    outputs: {},
    status: "done",
  };
  api.launches.set(LAUNCH_ID, { ...launchPlain(), ...owned });
  api.launches.set("launch_two", {
    ...launchPlain(),
    ...owned,
    _id: "launch_two",
  });
  await open("/launches");
  const card = page.locator(`.card[data-launch=${LAUNCH_ID}]`);
  const dialog = page.getByRole("dialog");

  await card.getByTestId("launch-delete").click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await card.getByTestId("launch-delete").click();
  await dialog.getByRole("button", { name: "Delete" }).click();

  await expect(page.locator(".card")).toHaveCount(1);
  await expect(page.locator(".card[data-launch=launch_two]")).toBeVisible();
  await expect(
    page.locator(".card[data-launch=launch_two]").getByTestId("launch-open"),
  ).toHaveAttribute("href", "/launches/launch_two");
  expect(api.launches.has(LAUNCH_ID)).toBe(false);
});

// "Save as test case" (ADR 0040): an ended launch drafts a Test Case of its
// Project, which the editor names and saves.
test("saves an ended launch as a test case of its project", async ({
  page,
  open,
  api,
}) => {
  api.launches.set(LAUNCH_ID, {
    ...launchPlain(),
    status: "done",
    launchedBy: { _id: USER_IDS.owner },
    outputs: {
      result: {
        _id: "result",
        title: "Result",
        type: "string",
        data: { value: "A cat sleeps", length: 12 },
      },
    },
  });
  await open("/launches");

  await page.getByTestId("launch-save-as-test").click();
  await expect(page.getByTestId("test-case-from-launch")).toBeVisible();
  await expect(
    page
      .getByTestId("test-case-input-topic")
      .locator("input, textarea")
      .first(),
  ).toHaveValue("Cats");
  await page.getByTestId("test-case-name").fill("Cats from a launch");
  await page.getByTestId("test-case-save").click();

  await expect(page.getByTestId("test-case-open")).toHaveText(
    "Cats from a launch",
  );
  // the launch is not asked about again for the next new case
  await expect(page).not.toHaveURL(/launch=/);
  expect(api.testCases).toMatchObject([
    {
      name: "Cats from a launch",
      inputs: { topic: "Cats" },
      // the project's output is json, compared as text
      checks: [
        { output: "result", kind: "equals", expected: '"A cat sleeps"' },
      ],
    },
  ]);
});

// Only admins change the tests of a locked Project (ADR 0041); the launch
// pages don't know the lock, so the click answers with the reason.
test("says why a launch of a locked project can't be saved as a test case", async ({
  page,
  open,
  api,
}) => {
  api.launches.set(LAUNCH_ID, {
    ...launchPlain(),
    status: "done",
    launchedBy: { _id: USER_IDS.owner },
  });
  api.projects.get(PROJECT_A_ID)["lock"] = {
    createdBy: { _id: USER_IDS.admin },
    createdAt: "2026-12-01T00:00:00.000Z",
  };
  api.testCases = [testCasePlain()];
  await open("/launches");

  await page.getByTestId("launch-save-as-test").click();

  await expect(page.getByTestId("test-case-refused")).toHaveText(
    "This project is locked: only an admin can change its tests.",
  );
  await expect(page.getByTestId("test-case-name")).toHaveCount(0);

  await page
    .locator("app-test-case")
    .getByRole("button", { name: "Close", exact: true })
    .click();

  await expect(page.getByTestId("test-case-refused")).toHaveCount(0);
  await expect(page.getByTestId("tests-locked-hint")).toBeVisible();
  await expect(page.getByTestId("test-case-new")).toHaveCount(0);
  await expect(page.getByTestId("test-case-delete")).toHaveCount(0);
});
