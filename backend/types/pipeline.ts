export type PipelineEventType =
  | "node_running"
  | "node_done"
  | "node_progress"
  | "node_error"
  | "node_flow"
  | "node_not_ready"
  | "node_reset"
  | "node_gonna_repeat"
  // an interrupt stopped the running node, see launching.interrupt
  | "node_stopped"
  | "set_pipeline_output"
  | "launch_heartbeat"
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
  | "video"
  | "video[]";
