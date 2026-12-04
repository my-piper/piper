import { Plain, PROJECT_A_ID } from "../fixtures/plain";
import { expect, expectSaved, test } from "./support/test";

test("overrides a bound variable with the project's own value, then clears it", async ({
  page,
  api,
  open,
}) => {
  const project = api.projects.get(PROJECT_A_ID);
  const nodes = (project["pipeline"] as Plain)["nodes"] as Plain;
  (nodes["node_one"] as Plain)["environment"] = {
    MODEL: { type: "string" },
    API_URL: { type: "string" },
  };
  api.globalEnvironment = {
    variables: { MODEL: "gpt-5", API_URL: "http://global.piper.test" },
    visible: ["MODEL", "API_URL"],
  };
  await open(`/en/projects/${PROJECT_A_ID}/environment`);
  const row = (key: string) =>
    page.locator("tr.variable", {
      has: page.locator("code", { hasText: key }),
    });
  const model = row("MODEL");
  await expect(model.getByLabel("Value")).toHaveAttribute(
    "placeholder",
    "gpt-5",
  );
  await expect(model.getByLabel("Value")).toHaveAttribute("readonly", "");

  await model.getByLabel("Source").selectOption({ label: "This project" });
  await model.getByLabel("Value").fill("gpt-6");
  await page.getByRole("button", { name: "Save" }).click();

  await expect
    .poll(
      () =>
        (api.projects.get(PROJECT_A_ID)["environment"] as Plain)["variables"],
    )
    .toEqual({ MODEL: "gpt-6", API_URL: "http://dummy.piper.test" });
  await expectSaved(page);

  await page.getByRole("button", { name: "Clear" }).click();

  await expect(model.getByLabel("Value")).toHaveAttribute("readonly", "");
  await expect(row("API_URL").getByLabel("Value")).toHaveAttribute(
    "placeholder",
    "http://global.piper.test",
  );
  await expect
    .poll(
      () =>
        (api.projects.get(PROJECT_A_ID)["environment"] as Plain)["variables"],
    )
    .toEqual({});
});
