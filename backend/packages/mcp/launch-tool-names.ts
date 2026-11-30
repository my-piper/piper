/**
 * The names of the launch control tools (ADR 0015). A Deploy tool never takes
 * one of them, and none contains "__", which only a Deploy tool name does.
 */
export const LAUNCH_TOOL_NAMES: readonly string[] = [
  "list_launches",
  "get_launch",
  "interrupt_launch",
  "get_launch_logs",
];
