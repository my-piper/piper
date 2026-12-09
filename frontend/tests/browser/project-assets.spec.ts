import { PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

// The Assets tab (#797): the common Project tab toolbar over a card grid
// whose 4:3 frames line up whatever the media's own shape, in both themes.

const ASSETS = /^\/api\/assets$/;

const assets = [
  {
    _id: "wide",
    createdAt: "2026-01-03T10:00:00.000Z",
    type: "image",
    format: "png",
    width: 1600,
    height: 400,
    folder: "renders",
    url: "/fixture-media/wide.png",
  },
  {
    _id: "tall",
    createdAt: "2026-01-02T10:00:00.000Z",
    type: "image",
    format: "jpeg",
    width: 400,
    height: 1600,
    url: "/fixture-media/tall.jpg",
  },
  {
    _id: "sound",
    createdAt: "2026-01-01T10:00:00.000Z",
    type: "audio",
    format: "mp3",
    url: "/fixture-media/sound.mp3",
  },
  {
    _id: "bundle",
    createdAt: "2025-12-31T10:00:00.000Z",
    type: "archive",
    format: "zip",
    url: "/fixture-media/bundle.zip",
  },
];

for (const colorScheme of ["dark", "light"] as const) {
  test(`lays the assets out in equal 4:3 frames (${colorScheme})`, async ({
    page,
    api,
    open,
    allowConsoleErrors,
  }) => {
    // the fixture media doesn't exist: the frames hold their shape without it
    allowConsoleErrors(/status of 404/);
    await page.emulateMedia({ colorScheme });
    api.override("GET", ASSETS, { status: 200, json: assets });

    await open(`/en/projects/${PROJECT_A_ID}/assets`);

    await expect(page.locator("app-assets header.toolbar h2")).toHaveText(
      "Assets",
    );
    await expect(page.getByTestId("upload")).toBeVisible();
    const frames = page.locator("app-assets .card .frame");
    await expect(frames).toHaveCount(4);
    const boxes = await Promise.all(
      (await frames.all()).map((frame) => frame.boundingBox()),
    );
    for (const box of boxes) {
      expect(box.width).toBeCloseTo(boxes[0].width, 0);
      expect(box.height).toBeCloseTo((box.width * 3) / 4, 0);
    }
    await expect(page.locator("[data-asset=wide] .caption")).toContainText(
      "PNG · 1600×400",
    );
    await expect(page.locator("[data-asset=bundle] .frame")).toContainText(
      "zip",
    );
    await expect(page.getByTestId("asset-folder")).toHaveText("renders");
  });
}

test("says so when the Project has no assets", async ({ page, open }) => {
  await open(`/en/projects/${PROJECT_A_ID}/assets`);

  await expect(page.getByTestId("assets-empty")).toContainText("No assets yet");
});

test("names the global Assets page only in the top bar", async ({
  page,
  open,
}) => {
  await open("/en/assets");

  await expect(page.getByTestId("app-crumbs")).toHaveText("Assets");
  await expect(page.getByTestId("assets-empty")).toBeVisible();
  await expect(page.locator("app-assets h2")).toHaveCount(0);
});
