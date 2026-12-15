import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { ExecutionPolicyError } from "./execution-policy-error";
import type { ToolExecuteRequest, ToolExecutor } from "./executor-types";

export const TOOL_EXECUTION_DISABLED_MESSAGE =
  "Tool execution is disabled on this registry instance (TOOL_EXECUTION_ENABLED=false).";

/**
 * Disabled Executor
 * Used when TOOL_EXECUTION_ENABLED=false: the registry serves catalog data only
 * and never starts an MCP server, locally or in a sandbox.
 */
export class DisabledExecutor implements ToolExecutor {
  async executeTool(_request: ToolExecuteRequest): Promise<unknown> {
    throw new ExecutionPolicyError(TOOL_EXECUTION_DISABLED_MESSAGE);
  }

  async listTools(_packageName: string, _accessToken?: string): Promise<Tool[]> {
    throw new ExecutionPolicyError(TOOL_EXECUTION_DISABLED_MESSAGE);
  }
}
