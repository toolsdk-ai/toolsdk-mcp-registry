import { randomUUID } from "node:crypto";
import path from "node:path";
import { Boxd, type ExecResult } from "@boxd-sh/sdk";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getBoxdConfig } from "../../../shared/config/environment";
import { getDirname } from "../../../shared/utils/file-util";
import { extractLastOuterJSON } from "../../../shared/utils/string-util";
import { PackageRepository } from "../../package/package-repository";
import type { MCPServerPackageConfig } from "../../package/package-types";
import type {
  MCPExecuteResult,
  MCPToolResult,
  SandboxClient,
  SandboxExecuteResult,
} from "../sandbox-types";
import { generateMCPTestCode } from "../sandbox-utils";

export const BOXD_WORKDIR = "/home/boxd/mcpspace";
const MCP_SDK_VERSION = "1.21.1";
const PNPM_VERSION = "10";
const READY_TIMEOUT_MS = 3 * 60 * 1000;
const SETUP_TIMEOUT_MS = 5 * 60 * 1000;
const RUN_TIMEOUT_MS = 5 * 60 * 1000;

// Installs pnpm (the generated code starts MCP servers with `pnpx`) and the MCP SDK the
// generated code imports. Skipped when the machine already has both, e.g. from BOXD_SNAPSHOT.
export const BOXD_SETUP_COMMAND = [
  "set -e",
  `mkdir -p ${BOXD_WORKDIR}`,
  `cd ${BOXD_WORKDIR}`,
  `command -v pnpx >/dev/null || sudo npm install -g --prefix /usr/local pnpm@${PNPM_VERSION}`,
  "[ -f package.json ] || npm init -y >/dev/null",
  `[ -d node_modules/@modelcontextprotocol/sdk ] || pnpm add @modelcontextprotocol/sdk@${MCP_SDK_VERSION}`,
].join("\n");

// Singleton boxd client shared across all instances to prevent memory leaks
let sharedBoxdClient: Boxd | null = null;

function getBoxdClient(): Boxd {
  if (!sharedBoxdClient) {
    const config = getBoxdConfig();
    if (!config.apiKey) {
      throw new Error("[BoxdSandboxClient] BOXD_API_KEY is required for the BOXD sandbox provider");
    }

    sharedBoxdClient = new Boxd({
      apiKey: config.apiKey,
      ...(config.region ? { region: config.region } : {}),
    });
    console.log("[BoxdSandboxClient] Shared boxd client initialized");
  }
  return sharedBoxdClient;
}

/**
 * boxd Sandbox Client
 * Implements SandboxClient interface for the boxd provider.
 * Each sandbox is an isolated boxd machine (https://boxd.sh?ref=toolsdk-mcp-registry).
 */
export class BoxdSandboxClient implements SandboxClient {
  private machineId: string | null = null;
  private initializing: Promise<void> | null = null;
  private readonly packageRepository: PackageRepository;
  private readonly runtime: "node" | "python" | "java" | "go";

  constructor(runtime: "node" | "python" | "java" | "go" = "node") {
    const __dirname = getDirname(import.meta.url);
    const packagesDir = path.join(__dirname, "../../../../packages");
    this.packageRepository = new PackageRepository(packagesDir);
    this.runtime = runtime;
  }

  async initialize(): Promise<void> {
    if (this.machineId) {
      return;
    }
    if (this.initializing) {
      await this.initializing;
      return;
    }

    const init = this.createMachine();
    this.initializing = init;
    try {
      await init;
    } finally {
      if (this.initializing === init) {
        this.initializing = null;
      }
    }
  }

  private async createMachine(): Promise<void> {
    let createdId: string | null = null;

    try {
      const boxd = getBoxdClient();
      const config = getBoxdConfig();
      const name = `${config.machinePrefix}-${this.runtime}-${randomUUID().slice(0, 8)}`;
      const common = {
        name,
        isolated: true,
        labels: { app: "toolsdk-mcp-registry" },
        // Deletes the machine this long after it boots, in case destroy() never runs
        config: { autoDestroyTimeout: config.autoDestroySeconds },
        ...(config.org ? { org: config.org } : {}),
      };
      const machine = await boxd.machines.create(
        config.snapshot ? { ...common, fromSnapshot: config.snapshot } : common,
      );
      createdId = machine.id;

      await boxd.machines.waitUntilReady(machine.id, { timeout: READY_TIMEOUT_MS });

      const setup = await boxd.machines.exec(machine.id, {
        command: BOXD_SETUP_COMMAND,
        timeout: SETUP_TIMEOUT_MS,
      });
      if (setup.exitCode !== 0) {
        throw new Error(
          `Sandbox setup failed (exit ${setup.exitCode}): ${setup.stderr || setup.stdout}`,
        );
      }

      this.machineId = machine.id;
      console.log(`[BoxdSandboxClient] Sandbox created successfully: ${name} (${machine.id})`);
    } catch (error) {
      if (createdId) {
        this.deleteMachineAsync(createdId);
      }
      throw error;
    }
  }

  private async executeCode(code: string): Promise<SandboxExecuteResult> {
    if (!this.machineId) {
      throw new Error("Sandbox not initialized. Call initialize() first.");
    }

    const boxd = getBoxdClient();
    const fileName = `mcp_${Date.now()}_${randomUUID().slice(0, 8)}.mjs`;
    let response: ExecResult;
    try {
      await boxd.machines.files.upload(this.machineId, `${BOXD_WORKDIR}/${fileName}`, code);
      // The script holds the tool's env values, so remove it whatever the exit code
      response = await boxd.machines.exec(this.machineId, {
        command: `node ${fileName}; status=$?; rm -f ${fileName}; exit $status`,
        cwd: BOXD_WORKDIR,
        timeout: RUN_TIMEOUT_MS,
      });
    } catch (error) {
      // The machine is gone (deleted, or past BOXD_AUTO_DESTROY_SECONDS): start a new one next time
      if ((error as Error).name === "NotFoundError") {
        this.machineId = null;
      }
      throw error;
    }

    if (response.exitCode !== 0) {
      return {
        exitCode: response.exitCode,
        result: [response.stdout, response.stderr].filter((s) => s.trim()).join("\n"),
      };
    }

    return {
      exitCode: 0,
      result: response.stdout,
    };
  }

  async listTools(packageKey: string): Promise<Tool[]> {
    const mcpServerConfig: MCPServerPackageConfig =
      this.packageRepository.getPackageConfig(packageKey);
    const testCode: string = generateMCPTestCode(mcpServerConfig, "listTools");

    const response = await this.executeCode(testCode);

    if (response.exitCode !== 0) {
      throw new Error(`Failed to list tools: ${response.result}`);
    }

    const parsedResultStr = extractLastOuterJSON(response.result);
    const result: MCPToolResult = JSON.parse(parsedResultStr);

    return result.tools;
  }

  async executeTool(
    packageKey: string,
    toolName: string,
    argumentsObj: Record<string, unknown>,
    envs?: Record<string, string>,
  ): Promise<unknown> {
    const mcpServerConfig: MCPServerPackageConfig =
      this.packageRepository.getPackageConfig(packageKey);
    const testCode: string = generateMCPTestCode(
      mcpServerConfig,
      "executeTool",
      toolName,
      argumentsObj,
      envs,
    );

    const response = await this.executeCode(testCode);

    if (response.exitCode !== 0) {
      throw new Error(`Failed to execute tool: ${response.result}`);
    }

    const parsedResultStr = extractLastOuterJSON(response.result);
    const result: MCPExecuteResult = JSON.parse(parsedResultStr);

    if (result.isError) {
      console.error("[BoxdSandboxClient] Tool execution error:", result.errorMessage);
      throw new Error(result.errorMessage);
    }

    return result;
  }

  async destroy(): Promise<void> {
    if (!this.machineId) {
      return;
    }

    const machineIdToDelete = this.machineId;
    this.machineId = null; // Clear immediately to avoid duplicate calls

    // Asynchronously clean up the machine without blocking result return
    this.deleteMachineAsync(machineIdToDelete);
  }

  private deleteMachineAsync(machineId: string): void {
    getBoxdClient()
      .machines.delete(machineId)
      .then(() => {
        console.log(`[BoxdSandboxClient] Sandbox ${machineId} destroyed successfully`);
      })
      .catch((err: Error) => {
        const errorMessage = err.message;

        if (err.name === "NotFoundError" || errorMessage.includes("not found")) {
          console.log(
            `[BoxdSandboxClient] Sandbox ${machineId} already destroyed (not found on platform)`,
          );
        } else {
          console.warn(
            `[BoxdSandboxClient] Warning: Could not destroy sandbox ${machineId}:`,
            errorMessage,
          );
        }
      });
  }
}
