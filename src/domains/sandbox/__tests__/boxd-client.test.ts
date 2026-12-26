import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const machines = {
  create: vi.fn(),
  waitUntilReady: vi.fn(),
  exec: vi.fn(),
  delete: vi.fn(),
  files: { upload: vi.fn() },
};
const boxdOptions: unknown[] = [];

vi.mock("@boxd-sh/sdk", () => ({
  Boxd: class {
    machines = machines;
    constructor(opts: unknown) {
      boxdOptions.push(opts);
    }
  },
}));

const PACKAGE_KEY = "@modelcontextprotocol/server-everything";
const ENV_KEYS = [
  "BOXD_API_KEY",
  "BOXD_ORG",
  "BOXD_REGION",
  "BOXD_SNAPSHOT",
  "BOXD_MACHINE_PREFIX",
  "BOXD_AUTO_DESTROY_SECONDS",
] as const;

async function loadClient() {
  // Fresh module per test so the shared SDK client picks up the env of that test
  vi.resetModules();
  const mod = await import("../clients/boxd-client");
  return mod;
}

function ok(stdout = "") {
  return { stdout, stderr: "", exitCode: 0, success: true };
}

describe("BoxdSandboxClient", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    // Empty, not deleted: dotenv does not override a key that is already set
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      process.env[key] = "";
    }
    process.env.BOXD_API_KEY = "test-key";

    vi.clearAllMocks();
    boxdOptions.length = 0;
    machines.create.mockResolvedValue({ id: "m-1", name: "toolsdk-mcp-node-abc" });
    machines.waitUntilReady.mockResolvedValue({ id: "m-1", status: "running" });
    machines.exec.mockResolvedValue(ok());
    machines.delete.mockResolvedValue(undefined);
    machines.files.upload.mockResolvedValue(10);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
    vi.restoreAllMocks();
  });

  describe("initialize", () => {
    it("should create an isolated machine, wait for it, then prepare the workspace", async () => {
      // Arrange
      const { BoxdSandboxClient, BOXD_SETUP_COMMAND } = await loadClient();
      const client = new BoxdSandboxClient("node");

      // Act
      await client.initialize();

      // Assert
      expect(machines.create).toHaveBeenCalledTimes(1);
      const params = machines.create.mock.calls[0][0];
      expect(params.isolated).toBe(true);
      expect(params.name).toMatch(/^toolsdk-mcp-node-[0-9a-f]{8}$/);
      expect(params.labels).toEqual({ app: "toolsdk-mcp-registry" });
      expect(params.config).toEqual({ autoDestroyTimeout: 3600 });
      expect(params).not.toHaveProperty("org");
      expect(params).not.toHaveProperty("fromSnapshot");

      expect(machines.waitUntilReady).toHaveBeenCalledWith("m-1", expect.any(Object));
      expect(machines.exec).toHaveBeenCalledWith(
        "m-1",
        expect.objectContaining({ command: BOXD_SETUP_COMMAND }),
      );
      expect(machines.waitUntilReady.mock.invocationCallOrder[0]).toBeLessThan(
        machines.exec.mock.invocationCallOrder[0],
      );
    });

    it("should pass the API key, region, org, snapshot and name prefix from the environment", async () => {
      // Arrange
      process.env.BOXD_ORG = "my-org";
      process.env.BOXD_REGION = "fra";
      process.env.BOXD_SNAPSHOT = "mcp-node";
      process.env.BOXD_MACHINE_PREFIX = "mcp-test";
      process.env.BOXD_AUTO_DESTROY_SECONDS = "600";
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");

      // Act
      await client.initialize();

      // Assert
      expect(boxdOptions).toEqual([{ apiKey: "test-key", region: "fra" }]);
      const params = machines.create.mock.calls[0][0];
      expect(params.org).toBe("my-org");
      expect(params.fromSnapshot).toBe("mcp-node");
      expect(params.isolated).toBe(true);
      expect(params.name).toMatch(/^mcp-test-node-/);
      expect(params.config).toEqual({ autoDestroyTimeout: 600 });
    });

    it("should turn auto-destroy off with BOXD_AUTO_DESTROY_SECONDS=0", async () => {
      // Arrange
      process.env.BOXD_AUTO_DESTROY_SECONDS = "0";
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");

      // Act
      await client.initialize();

      // Assert
      expect(machines.create.mock.calls[0][0].config).toEqual({ autoDestroyTimeout: 0 });
    });

    it("should fail with a clear error when BOXD_API_KEY is missing", async () => {
      // Arrange
      process.env.BOXD_API_KEY = "";
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");

      // Act & Assert
      await expect(client.initialize()).rejects.toThrow("BOXD_API_KEY is required");
      expect(machines.create).not.toHaveBeenCalled();

      // The same instance works once the key is set
      process.env.BOXD_API_KEY = "test-key";
      await client.initialize();
      expect(machines.create).toHaveBeenCalledTimes(1);
    });

    it("should create only one machine for concurrent initialize calls", async () => {
      // Arrange
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");

      // Act
      await Promise.all([client.initialize(), client.initialize(), client.initialize()]);
      await client.initialize();

      // Assert
      expect(machines.create).toHaveBeenCalledTimes(1);
    });

    it("should delete the machine and allow a retry when setup fails", async () => {
      // Arrange
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");
      machines.exec.mockResolvedValueOnce({
        stdout: "",
        stderr: "npm ERR! network",
        exitCode: 1,
        success: false,
      });

      // Act & Assert
      await expect(client.initialize()).rejects.toThrow("Sandbox setup failed (exit 1)");
      expect(machines.delete).toHaveBeenCalledWith("m-1");

      machines.create.mockResolvedValueOnce({ id: "m-2", name: "toolsdk-mcp-node-def" });
      await client.initialize();
      expect(machines.create).toHaveBeenCalledTimes(2);
    });

    it("should delete the machine when it never becomes ready", async () => {
      // Arrange
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");
      machines.waitUntilReady.mockRejectedValueOnce(new Error("timed out"));

      // Act & Assert
      await expect(client.initialize()).rejects.toThrow("timed out");
      expect(machines.delete).toHaveBeenCalledWith("m-1");
      expect(machines.exec).not.toHaveBeenCalled();
    });
  });

  describe("listTools", () => {
    it("should upload the generated script, run it with node and parse the tools", async () => {
      // Arrange
      const { BoxdSandboxClient, BOXD_WORKDIR } = await loadClient();
      const client = new BoxdSandboxClient("node");
      await client.initialize();
      const tools = [{ name: "echo", inputSchema: { type: "object" } }];
      machines.exec.mockResolvedValueOnce(
        ok(`noise before ${JSON.stringify({ toolCount: 1, tools })}`),
      );

      // Act
      const result = await client.listTools(PACKAGE_KEY);

      // Assert
      expect(result).toEqual(tools);
      const [machineId, remotePath, code] = machines.files.upload.mock.calls[0];
      expect(machineId).toBe("m-1");
      expect(remotePath).toMatch(new RegExp(`^${BOXD_WORKDIR}/mcp_\\d+_[0-9a-f]{8}\\.mjs$`));
      expect(code).toContain(PACKAGE_KEY);
      expect(code).toContain("client.listTools()");

      const run = machines.exec.mock.calls.at(-1)?.[1];
      const fileName = remotePath.split("/").pop();
      expect(run.cwd).toBe(BOXD_WORKDIR);
      expect(run.command).toBe(`node ${fileName}; status=$?; rm -f ${fileName}; exit $status`);
    });

    it("should throw with stdout and stderr when the script exits non-zero", async () => {
      // Arrange
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");
      await client.initialize();
      machines.exec.mockResolvedValueOnce({
        stdout: '{"error":"spawn pnpx ENOENT"}',
        stderr: "Error in MCP test",
        exitCode: 1,
        success: false,
      });

      // Act & Assert
      await expect(client.listTools(PACKAGE_KEY)).rejects.toThrow(
        'Failed to list tools: {"error":"spawn pnpx ENOENT"}\nError in MCP test',
      );
    });

    it("should create a new machine on the next call when the machine is gone", async () => {
      // Arrange
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");
      await client.initialize();
      const notFound = Object.assign(new Error("machine not found"), { name: "NotFoundError" });
      machines.files.upload.mockRejectedValueOnce(notFound);

      // Act & Assert
      await expect(client.listTools(PACKAGE_KEY)).rejects.toThrow("machine not found");
      machines.create.mockResolvedValueOnce({ id: "m-2", name: "toolsdk-mcp-node-def" });
      await client.initialize();
      expect(machines.create).toHaveBeenCalledTimes(2);
    });

    it("should refuse to run before initialize", async () => {
      // Arrange
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");

      // Act & Assert
      await expect(client.listTools(PACKAGE_KEY)).rejects.toThrow("Sandbox not initialized");
      expect(machines.files.upload).not.toHaveBeenCalled();
    });
  });

  describe("executeTool", () => {
    it("should put the tool arguments in the script and return the result", async () => {
      // Arrange
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");
      await client.initialize();
      const toolResult = { content: [{ type: "text", text: "Echo: hi" }] };
      machines.exec.mockResolvedValueOnce(ok(JSON.stringify(toolResult)));

      // Act
      const result = await client.executeTool(PACKAGE_KEY, "echo", { message: "hi" });

      // Assert
      expect(result).toEqual(toolResult);
      const code = machines.files.upload.mock.calls[0][2];
      expect(code).toContain('name: "echo"');
      expect(code).toContain('{"message":"hi"}');
    });

    it("should pass the package's envs in the script and remove the script in the same exec", async () => {
      // Arrange
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");
      await client.initialize();
      machines.exec.mockResolvedValueOnce(ok(JSON.stringify({ content: [] })));

      // Act
      await client.executeTool(
        "@modelcontextprotocol/server-everart",
        "generate_image",
        { prompt: "a box" },
        { EVERART_API_KEY: "user-secret" },
      );

      // Assert
      const [, remotePath, code] = machines.files.upload.mock.calls[0];
      expect(code).toContain('"EVERART_API_KEY": "user-secret"');
      const fileName = remotePath.split("/").pop();
      expect(machines.exec.mock.calls.at(-1)?.[1].command).toContain(`rm -f ${fileName}`);
    });

    it("should throw the tool's error message when the tool reports an error", async () => {
      // Arrange
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");
      await client.initialize();
      machines.exec.mockResolvedValueOnce(
        ok(JSON.stringify({ result: null, isError: true, errorMessage: "unknown tool" })),
      );

      // Act & Assert
      await expect(client.executeTool(PACKAGE_KEY, "nope", {})).rejects.toThrow("unknown tool");
    });
  });

  describe("destroy", () => {
    it("should delete the machine by id once", async () => {
      // Arrange
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");
      await client.initialize();

      // Act
      await client.destroy();
      await client.destroy();

      // Assert
      expect(machines.delete).toHaveBeenCalledTimes(1);
      expect(machines.delete).toHaveBeenCalledWith("m-1");
    });

    it("should not throw when the machine is already gone", async () => {
      // Arrange
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");
      await client.initialize();
      const notFound = Object.assign(new Error("machine not found"), { name: "NotFoundError" });
      machines.delete.mockRejectedValueOnce(notFound);

      // Act & Assert
      await expect(client.destroy()).resolves.toBeUndefined();
      await vi.waitFor(() =>
        expect(console.log).toHaveBeenCalledWith(expect.stringContaining("already destroyed")),
      );
    });

    it("should do nothing before initialize", async () => {
      // Arrange
      const { BoxdSandboxClient } = await loadClient();
      const client = new BoxdSandboxClient("node");

      // Act
      await client.destroy();

      // Assert
      expect(machines.delete).not.toHaveBeenCalled();
    });
  });
});
