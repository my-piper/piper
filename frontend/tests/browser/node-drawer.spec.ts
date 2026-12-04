import { LAUNCH_ROOM } from "../../src/consts/rooms";
import { LAUNCH_ID, launchPlain, nodeEventPlain } from "../fixtures/plain";
import { expect, test } from "./support/test";

/**
 * The node drawer of a launch (#686): its tabs read the node from the Launch
 * feed and follow the launch room's node events while open.
 */
test("follows a running node in the drawer's outputs, inputs, state and jobs", async ({
  page,
  open,
  api,
  server,
}) => {
  api.launches.set(LAUNCH_ID, launchPlain());
  api.nodeStatus.set(`${LAUNCH_ID}/node_one`, { state: "running" });
  api.nodeState.set(`${LAUNCH_ID}/node_one`, { attempt: 2 });
  api.nodeJobs.set(`${LAUNCH_ID}/node_one`, [
    {
      id: "7",
      attemptsMade: 1,
      maxAttempts: 3,
      createdAt: "2026-03-01T12:00:00.000Z",
      result: "Generated",
    },
  ]);

  await open(`/en/launches/${LAUNCH_ID}/(right:nodes/node_one/outputs)`);
  const drawer = page.locator("app-node-in-launch");
  const text = drawer.locator("app-node-outputs li[data-type=string]");
  await expect(text).toBeVisible();
  await expect(text).not.toHaveClass(/filled/);
  await expect
    .poll(() =>
      server.roomEvents.some(
        (e) => e.type === "join" && e.room === LAUNCH_ROOM(LAUNCH_ID),
      ),
    )
    .toBe(true);

  api.nodeStatus.set(`${LAUNCH_ID}/node_one`, { state: "done" });
  api.nodeOutputs.set(`${LAUNCH_ID}/node_one`, { text: "A heron at dusk" });
  server.emit(LAUNCH_ROOM(LAUNCH_ID), "node_done", nodeEventPlain());

  await expect(text).toHaveClass(/filled/);
  await expect(text.locator("app-io-value")).toHaveText("A heron at dusk");

  await drawer.getByRole("link", { name: "Inputs", exact: true }).click();
  await expect(drawer.locator("app-node-inputs li").first()).toContainText(
    "Prompt",
  );

  await drawer.getByRole("link", { name: "State", exact: true }).click();
  await expect(drawer.locator("app-node-state pre")).toContainText(
    '"attempt": 2',
  );

  await drawer.getByRole("link", { name: "Jobs", exact: true }).click();
  await expect(drawer.locator("app-node-jobs .card small")).toHaveText(
    "Generated",
  );
});
