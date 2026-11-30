import { LaunchProgress } from "packages/launches/wait-for-launch";

/** The params of an MCP `notifications/progress`, without the token. */
export type ToolProgress = { progress: number; total: number; message: string };

/**
 * Turns the progress `waitForLaunch` reports into MCP progress: the Nodes
 * done out of all of them. MCP wants the progress to grow with every
 * notification, so a report that doesn't add a done Node is not sent.
 */
export function progressReporter(
  send: (progress: ToolProgress) => void
): (progress: LaunchProgress) => void {
  let sent: number | undefined;
  return ({ done, total }) => {
    if (sent !== undefined && done <= sent) {
      return;
    }
    sent = done;
    send({ progress: done, total, message: `${done} of ${total} nodes done` });
  };
}
