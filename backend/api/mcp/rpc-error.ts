import { Response } from "express";

/** JSON-RPC error codes the MCP app answers outside an MCP exchange. */
export const RPC_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  internal: -32603,
  methodNotAllowed: -32000,
  unauthorized: -32001,
  notFound: -32002,
} as const;

/**
 * Answers a JSON-RPC error with no request id. The message is always a text
 * of the app's own, never an exception's.
 */
export function rpcError(
  res: Response,
  status: number,
  code: number,
  message: string
) {
  res
    .status(status)
    .json({ jsonrpc: "2.0", error: { code, message }, id: null });
}
