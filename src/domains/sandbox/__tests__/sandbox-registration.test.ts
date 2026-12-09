import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSandboxProvider } from "../../../shared/config/environment";
import { ExecutorFactory } from "../../executor/executor-factory";
import { SandboxExecutor } from "../../executor/sandbox-executor";
import { packageNameQuerySchema, ToolExecuteSchema } from "../../package/package-schema";
import { BoxdSandboxClient } from "../clients/boxd-client";
import { SandboxFactory } from "../sandbox-factory";
import { VALID_SANDBOX_PROVIDERS } from "../sandbox-types";

describe("BOXD sandbox provider registration", () => {
  const savedProvider = process.env.MCP_SANDBOX_PROVIDER;

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    if (savedProvider === undefined) {
      delete process.env.MCP_SANDBOX_PROVIDER;
    } else {
      process.env.MCP_SANDBOX_PROVIDER = savedProvider;
    }
    vi.restoreAllMocks();
  });

  it("should list BOXD as a valid provider", () => {
    expect(VALID_SANDBOX_PROVIDERS).toContain("BOXD");
  });

  it("should read BOXD from MCP_SANDBOX_PROVIDER in any case", () => {
    process.env.MCP_SANDBOX_PROVIDER = "boxd";
    expect(getSandboxProvider()).toBe("BOXD");
  });

  it("should create a BoxdSandboxClient from the factory", () => {
    expect(SandboxFactory.create("node", "BOXD")).toBeInstanceOf(BoxdSandboxClient);
  });

  it("should create a SandboxExecutor when BOXD is requested", () => {
    expect(ExecutorFactory.create("BOXD")).toBeInstanceOf(SandboxExecutor);
  });

  it("should accept BOXD as sandboxProvider in the API schemas", () => {
    expect(
      packageNameQuerySchema.parse({ packageName: "x", sandboxProvider: "BOXD" }).sandboxProvider,
    ).toBe("BOXD");
    expect(
      ToolExecuteSchema.parse({
        packageName: "x",
        toolKey: "echo",
        inputData: {},
        sandboxProvider: "BOXD",
      }).sandboxProvider,
    ).toBe("BOXD");
  });
});
