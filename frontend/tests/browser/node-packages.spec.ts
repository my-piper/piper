import { Plain } from "../fixtures/plain";
import { expect, test } from "./support/test";

// The admin's Node Packages page (#684): an OnPush list kept in signals that
// follows its routed dialogs, the update state and deletions.

function textTools(): Plain {
  return {
    _id: "text_tools",
    title: "Text tools",
    description: "Text helpers",
    version: 2,
    nodeCount: 3,
  };
}

test.describe("node packages", () => {
  test.use({ signedInAs: "admin" });

  test.beforeEach(({ api }) => {
    // backend/api/node-packages: the list, one package and the update state
    let packages = [
      textTools(),
      {
        _id: "image_tools",
        title: "Image tools",
        description: "Image helpers",
        version: 1,
        nodeCount: 0,
      },
    ];
    api.on("GET", "/api/node-packages", () => ({
      status: 200,
      json: packages,
    }));
    api.on("GET", "/api/node-packages/updates/state", () => ({
      status: 200,
      json: {
        status: null,
        updates: [
          {
            current: textTools(),
            updated: { ...textTools(), version: 3 },
          },
        ],
      },
    }));
    api.on("GET", "/api/node-packages/:id", ({ params }) => ({
      status: 200,
      json: packages.find(({ _id }) => _id === params["id"]),
    }));
    // the stored package without its node count, like the backend answers
    api.on("POST", "/api/node-packages/:id", ({ params, body }) => ({
      status: 200,
      json: { ...(body as Plain), _id: params["id"] },
    }));
    api.on("DELETE", "/api/node-packages/:id", ({ params }) => {
      packages = packages.filter(({ _id }) => _id !== params["id"]);
      return { status: 200, json: null };
    });
  });

  test("lists packages and counts available updates", async ({
    page,
    open,
  }) => {
    await open("/en/packages");

    const rows = page.locator("tbody tr:not(.loading)");
    await expect(rows.locator("td:nth-child(1)")).toHaveText([
      "Text tools",
      "Image tools",
    ]);
    await expect(rows.locator("td:nth-child(4)")).toHaveText(["3", "0"]);
    await expect(
      page.locator(".toolbar button", { hasText: "Check updates" }),
    ).toContainText("1");
  });

  test("shows an edited package in the list once its dialog saves", async ({
    page,
    open,
  }) => {
    await open("/en/packages/text_tools");
    const dialog = page.locator("tui-dialog");
    await expect(dialog.locator("#package-title")).toHaveValue("Text tools");

    await dialog.locator("#package-title").fill("Text tools v3");
    await dialog.locator("button[type=submit]").click();

    await expect(page).toHaveURL(/\/en\/packages$/);
    await expect(dialog).toHaveCount(0);
    const first = page.locator("tbody tr:not(.loading)").first();
    await expect(first.locator("td:nth-child(1)")).toHaveText("Text tools v3");
    await expect(first.locator("td:nth-child(3)")).toContainText("3");
    await expect(first.locator("td:nth-child(4)")).toHaveText("3");
  });

  test("drops a package's row once it is deleted", async ({ page, open }) => {
    await open("/en/packages");
    const rows = page.locator("tbody tr:not(.loading) td:nth-child(1)");
    await expect(rows).toHaveText(["Text tools", "Image tools"]);

    await page.locator("tbody tr button.delete").first().click();
    await page.locator("tui-dialog button", { hasText: "Delete" }).click();

    await expect(rows).toHaveText(["Image tools"]);
  });
});
