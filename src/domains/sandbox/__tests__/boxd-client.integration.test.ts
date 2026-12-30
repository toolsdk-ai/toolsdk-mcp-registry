import { Boxd, NotFoundError } from "@boxd-sh/sdk";
import { describe, expect, it, vi } from "vitest";
import { getBoxdConfig } from "../../../shared/config/environment";
import { BoxdSandboxClient } from "../clients/boxd-client";

/**
 * Integration tests for BoxdSandboxClient
 * These tests create a real boxd machine. They run only with BOXD_E2E=1 and BOXD_API_KEY set:
 *
 *   BOXD_E2E=1 BOXD_API_KEY=... pnpm vitest run src/domains/sandbox/__tests__/boxd-client.integration.test.ts
 *
 * BOXD_ORG, BOXD_REGION, BOXD_SNAPSHOT and BOXD_MACHINE_PREFIX are honoured as in the server.
 */
const PACKAGE_KEY = "@modelcontextprotocol/server-everything";

describe.runIf(process.env.BOXD_E2E === "1")("BoxdSandboxClient - Integration", () => {
  it("should list and call a tool in a machine, then delete the machine", async () => {
    // Arrange
    const client = new BoxdSandboxClient("node");
    const config = getBoxdConfig();
    const boxd = new Boxd({
      apiKey: config.apiKey,
      ...(config.region ? { region: config.region } : {}),
    });

    try {
      // Act
      await client.initialize();
      const machineId = (client as unknown as { machineId: string }).machineId;
      console.log(`Machine ready: ${machineId}`);

      const tools = await client.listTools(PACKAGE_KEY);
      const result = await client.executeTool(PACKAGE_KEY, "echo", { message: "hello from boxd" });

      // Assert
      expect(tools.map((tool) => tool.name)).toContain("echo");
      expect(JSON.stringify(result)).toContain("hello from boxd");

      const machine = await boxd.machines.get(machineId);
      expect(machine.networking.isolated).toBe(true);
      expect(machine.idle.destroyAfter).toBe(config.autoDestroySeconds);

      await client.destroy();
      await vi.waitFor(
        async () => {
          await expect(boxd.machines.get(machineId)).rejects.toBeInstanceOf(NotFoundError);
        },
        { timeout: 30_000, interval: 1_000 },
      );
    } finally {
      await client.destroy();
    }
  }, 300_000);
});
