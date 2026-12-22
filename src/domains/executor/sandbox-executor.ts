import path from "node:path";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getDirname } from "../../shared/utils/file-util";
import { PackageRepository } from "../package/package-repository";
import { SandboxPoolSO } from "../sandbox/sandbox-pool-so";
import type { MCPSandboxProvider, SandboxClient } from "../sandbox/sandbox-types";
import { ExecutionPolicyError } from "./execution-policy-error";
import type { ToolExecuteRequest, ToolExecutor } from "./executor-types";
/**
 * Sandbox Executor
 * Executes MCP tools in a sandbox environment.
 *
 * Fails closed: if the sandbox cannot run a package (unsupported runtime, sandbox
 * creation or execution error), the request fails. Package code is never run on
 * the registry host as a substitute.
 */
export class SandboxExecutor implements ToolExecutor {
  private readonly provider: MCPSandboxProvider;
  private readonly sandboxPool: SandboxPoolSO;
  private readonly packageRepository: PackageRepository;
  constructor(provider: MCPSandboxProvider) {
    this.provider = provider;
    this.sandboxPool = SandboxPoolSO.getInstance();
    const __dirname = getDirname(import.meta.url);
    const packagesDir = path.join(__dirname, "../../../packages");
    this.packageRepository = new PackageRepository(packagesDir);
  }
  private resolveSandboxRuntime(packageName: string): "node" {
    const mcpServerConfig = this.packageRepository.getPackageConfig(packageName);
    const runtime = mcpServerConfig.runtime || "python";
    // Sandbox only supports the node runtime.
    if (runtime !== "node") {
      throw new ExecutionPolicyError(
        `Runtime '${runtime}' is not supported by the ${this.provider} sandbox for package '${packageName}'.`,
      );
    }
    return runtime;
  }
  async executeTool(request: ToolExecuteRequest): Promise<unknown> {
    const runtime = this.resolveSandboxRuntime(request.packageName);
    const sandboxClient = await this.sandboxPool.acquire(runtime, this.provider);
    try {
      await sandboxClient.initialize();
      const result = await sandboxClient.executeTool(
        request.packageName,
        request.toolKey,
        request.inputData || {},
        request.envs,
      );
      console.log(
        JSON.stringify({ executor: "sandbox", event: "tool_success", toolKey: request.toolKey }),
      );
      return result;
    } catch (error) {
      console.error(
        `[SandboxExecutor] Sandbox execution failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    } finally {
      await this.sandboxPool.release(runtime, this.provider);
    }
  }
  async listTools(packageName: string, _accessToken?: string): Promise<Tool[]> {
    const runtime = this.resolveSandboxRuntime(packageName);
    const sandboxClient: SandboxClient = await this.sandboxPool.acquire(runtime, this.provider);
    try {
      await sandboxClient.initialize();
      const tools = await sandboxClient.listTools(packageName);
      console.log(`[SandboxExecutor] Tools list retrieved successfully for package ${packageName}`);
      return tools;
    } catch (error) {
      console.error(
        `[SandboxExecutor] Sandbox list tools failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    } finally {
      await this.sandboxPool.release(runtime, this.provider);
    }
  }
}
