import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { localExecuteTool, localListTools, localExecutorCtor, acquire, release, getPackageConfig } =
  vi.hoisted(() => ({
    localExecuteTool: vi.fn(),
    localListTools: vi.fn(),
    localExecutorCtor: vi.fn(),
    acquire: vi.fn(),
    release: vi.fn(),
    getPackageConfig: vi.fn(),
  }));

vi.mock("../local-executor", () => ({
  LocalExecutor: class {
    constructor() {
      localExecutorCtor();
    }
    executeTool = localExecuteTool;
    listTools = localListTools;
  },
}));

vi.mock("../../sandbox/sandbox-pool-so", () => ({
  SandboxPoolSO: { getInstance: () => ({ acquire, release }) },
}));

vi.mock("../../package/package-repository", () => ({
  PackageRepository: class {
    getPackageConfig = getPackageConfig;
  },
}));

import {
  getSandboxProvider,
  isHostExecutionAllowed,
  isToolExecutionEnabled,
} from "../../../shared/config/environment";
import { DisabledExecutor } from "../disabled-executor";
import { ExecutionPolicyError } from "../execution-policy-error";
import { ExecutorFactory } from "../executor-factory";
import { SandboxExecutor } from "../sandbox-executor";

const request = { packageName: "some-node-package", toolKey: "some_tool", inputData: {} };

describe("execution policy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    getPackageConfig.mockReturnValue({ runtime: "node" });
    release.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("environment", () => {
    it("enables tool execution by default", () => {
      vi.stubEnv("TOOL_EXECUTION_ENABLED", undefined);
      expect(isToolExecutionEnabled()).toBe(true);
    });

    it("disables tool execution when TOOL_EXECUTION_ENABLED=false", () => {
      vi.stubEnv("TOOL_EXECUTION_ENABLED", "false");
      expect(isToolExecutionEnabled()).toBe(false);
      vi.stubEnv("TOOL_EXECUTION_ENABLED", "FALSE");
      expect(isToolExecutionEnabled()).toBe(false);
    });

    it("rejects an unsupported MCP_SANDBOX_PROVIDER instead of using LOCAL", () => {
      vi.stubEnv("MCP_SANDBOX_PROVIDER", "SANDOK");
      expect(() => getSandboxProvider()).toThrow(/Unsupported MCP_SANDBOX_PROVIDER/);
    });

    it("allows host execution only for an enabled LOCAL instance", () => {
      vi.stubEnv("MCP_SANDBOX_PROVIDER", "LOCAL");
      expect(isHostExecutionAllowed()).toBe(true);

      vi.stubEnv("MCP_SANDBOX_PROVIDER", "SANDOCK");
      expect(isHostExecutionAllowed()).toBe(false);

      vi.stubEnv("MCP_SANDBOX_PROVIDER", "LOCAL");
      vi.stubEnv("TOOL_EXECUTION_ENABLED", "false");
      expect(isHostExecutionAllowed()).toBe(false);
    });
  });

  describe("ExecutorFactory", () => {
    it("returns a DisabledExecutor that refuses everything when execution is disabled", async () => {
      vi.stubEnv("TOOL_EXECUTION_ENABLED", "false");
      vi.stubEnv("MCP_SANDBOX_PROVIDER", "LOCAL");

      const executor = ExecutorFactory.create("LOCAL");

      expect(executor).toBeInstanceOf(DisabledExecutor);
      await expect(executor.executeTool(request)).rejects.toBeInstanceOf(ExecutionPolicyError);
      await expect(executor.listTools(request.packageName)).rejects.toBeInstanceOf(
        ExecutionPolicyError,
      );
      expect(localExecutorCtor).not.toHaveBeenCalled();
    });

    it("refuses a request override to LOCAL when a sandbox provider is configured", () => {
      vi.stubEnv("MCP_SANDBOX_PROVIDER", "SANDOCK");

      expect(() => ExecutorFactory.create("LOCAL")).toThrow(ExecutionPolicyError);
      expect(localExecutorCtor).not.toHaveBeenCalled();
    });

    it("uses the configured sandbox provider when no override is given", () => {
      vi.stubEnv("MCP_SANDBOX_PROVIDER", "SANDOCK");

      expect(ExecutorFactory.create()).toBeInstanceOf(SandboxExecutor);
    });

    it("keeps per-request provider selection on a LOCAL instance", () => {
      vi.stubEnv("MCP_SANDBOX_PROVIDER", "LOCAL");

      expect(ExecutorFactory.create("SANDOCK")).toBeInstanceOf(SandboxExecutor);
      ExecutorFactory.create();
      expect(localExecutorCtor).toHaveBeenCalledTimes(1);
    });
  });

  describe("SandboxExecutor", () => {
    it("fails the request when the sandbox fails, without running on the host", async () => {
      acquire.mockResolvedValue({
        initialize: vi.fn().mockRejectedValue(new Error("Failed to create sandbox")),
        executeTool: vi.fn(),
        listTools: vi.fn(),
      });
      const executor = new SandboxExecutor("SANDOCK");

      await expect(executor.executeTool(request)).rejects.toThrow("Failed to create sandbox");
      await expect(executor.listTools(request.packageName)).rejects.toThrow(
        "Failed to create sandbox",
      );
      expect(localExecuteTool).not.toHaveBeenCalled();
      expect(localListTools).not.toHaveBeenCalled();
      expect(release).toHaveBeenCalledTimes(2);
    });

    it("fails the request when the tool errors inside the sandbox", async () => {
      acquire.mockResolvedValue({
        initialize: vi.fn().mockResolvedValue(undefined),
        executeTool: vi.fn().mockRejectedValue(new Error("tool returned isError")),
        listTools: vi.fn(),
      });
      const executor = new SandboxExecutor("SANDOCK");

      await expect(executor.executeTool(request)).rejects.toThrow("tool returned isError");
      expect(localExecuteTool).not.toHaveBeenCalled();
    });

    it("refuses non-node runtimes instead of running them on the host", async () => {
      getPackageConfig.mockReturnValue({ runtime: "python" });
      const executor = new SandboxExecutor("SANDOCK");

      await expect(executor.executeTool(request)).rejects.toBeInstanceOf(ExecutionPolicyError);
      await expect(executor.listTools(request.packageName)).rejects.toBeInstanceOf(
        ExecutionPolicyError,
      );
      expect(acquire).not.toHaveBeenCalled();
      expect(localExecuteTool).not.toHaveBeenCalled();
    });

    it("treats a package without a runtime as python and refuses it", async () => {
      getPackageConfig.mockReturnValue({});
      const executor = new SandboxExecutor("SANDOCK");

      await expect(executor.executeTool(request)).rejects.toBeInstanceOf(ExecutionPolicyError);
      expect(acquire).not.toHaveBeenCalled();
    });
  });
});
