export type PipelineEventType =
  | "node_running"
  | "node_done"
  | "node_error"
  | "node_flow"
  | "node_not_ready"
  | "node_sandbox_unavailable"
  | "node_stopped"
  | "pipeline_done"
  | "launch_started"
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
