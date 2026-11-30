// The MCP shapes Piper builds (ADR 0015), typed here as plain objects so the
// services stay free of the MCP SDK: the `mcp.ts` entrypoint hands them over
// as they are.

/** The part of JSON Schema that tool input and output schemas use. */
export type JsonSchema = {
  type?: "boolean" | "integer" | "number" | "string" | "array" | "object";
  title?: string;
  description?: string;
  format?: "uri" | "date-time";
  enum?: unknown[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
};

/** A tool's `inputSchema` or `outputSchema`: always an object. */
export type ObjectSchema = JsonSchema & {
  type: "object";
  properties: Record<string, JsonSchema>;
};

export type TextContent = { type: "text"; text: string };

/** The result of a `tools/call`. */
export type ToolResult = {
  content: TextContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

export type ToolAnnotations = {
  readOnlyHint: boolean;
  openWorldHint: boolean;
  // only for a tool that changes something: whether it may undo work
  destructiveHint?: boolean;
  // whether calling it again with the same arguments changes nothing more
  idempotentHint?: boolean;
};

/** A tool as `tools/list` describes it. */
export type ToolDefinition = {
  name: string;
  title: string;
  description: string;
  inputSchema: ObjectSchema;
  outputSchema: ObjectSchema;
  annotations: ToolAnnotations;
};
