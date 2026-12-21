export type PipelineEventType =
  | "node_running"
  | "node_done"
  | "node_progress"
  | "node_error"
  | "node_flow"
  | "node_not_ready"
  // the sandbox could not run the node: it waits and runs again, see
  // packages/nodes/sandbox-wait
  | "node_sandbox_unavailable"
  | "node_reset"
  | "node_gonna_repeat"
  // an interrupt stopped the running node, see launching.interrupt
  | "node_stopped"
  | "set_pipeline_output"
  | "launch_heartbeat"
  // to the launch room when a scoped Launch starts, see LaunchStartedEvent
  | "launch_started"
  | "pipeline_done"
  // to the user's room for every ended Launch, see LaunchEndedEvent
  | "launch_ended";

export type PipelineIOType =
  | "boolean"
  | "integer"
  | "float"
  | "string"
  | "string[]"
  | "json"
  | "image"
  | "image[]"
  | "archive"
  | "audio"
  | "video";
