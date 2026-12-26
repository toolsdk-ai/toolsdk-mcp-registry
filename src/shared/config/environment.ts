import path from "node:path";
import dotenv from "dotenv";
import type { MCPSandboxProvider } from "../../domains/sandbox/sandbox-types";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

export function getSandboxProvider(): MCPSandboxProvider {
  const provider = (process.env.MCP_SANDBOX_PROVIDER || "LOCAL").toUpperCase();
  if (
    provider === "LOCAL" ||
    provider === "DAYTONA" ||
    provider === "SANDOCK" ||
    provider === "E2B" ||
    provider === "BOXD"
  ) {
    return provider as MCPSandboxProvider;
  }
  // Fail closed: a typo must not silently switch a sandboxed deployment to host execution.
  throw new Error(
    `[Environment] Unsupported MCP_SANDBOX_PROVIDER value '${provider}'. Expected one of LOCAL, SANDOCK, DAYTONA, E2B.`,
  );
}

/**
 * Whether this instance may start MCP servers at all (locally or in a sandbox).
 * Set TOOL_EXECUTION_ENABLED=false to serve catalog data only.
 */
export function isToolExecutionEnabled(): boolean {
  return (process.env.TOOL_EXECUTION_ENABLED ?? "true").toLowerCase() !== "false";
}

/**
 * Whether MCP servers may run directly on this host. Only true when execution is
 * enabled and the configured provider is LOCAL; a sandboxed deployment never
 * runs package code on the host.
 */
export function isHostExecutionAllowed(): boolean {
  return isToolExecutionEnabled() && getSandboxProvider() === "LOCAL";
}

export function getDaytonaConfig() {
  return {
    apiKey: process.env.DAYTONA_API_KEY || "",
    apiUrl: process.env.DAYTONA_API_URL,
  };
}

export function getSandockConfig() {
  return {
    apiKey: process.env.SANDOCK_API_KEY || "",
    apiUrl: process.env.SANDOCK_API_URL || "https://sandock.ai",
  };
}

export function getE2BConfig() {
  return {
    apiKey: process.env.E2B_API_KEY || "",
  };
}

function parseSeconds(value: string | undefined, fallback: number): number {
  const seconds = Number.parseInt(value ?? "", 10);
  return Number.isNaN(seconds) || seconds < 0 ? fallback : seconds;
}

export function getBoxdConfig() {
  return {
    apiKey: process.env.BOXD_API_KEY || "",
    org: process.env.BOXD_ORG || undefined,
    region: process.env.BOXD_REGION || undefined,
    snapshot: process.env.BOXD_SNAPSHOT || undefined,
    machinePrefix: process.env.BOXD_MACHINE_PREFIX || "toolsdk-mcp",
    autoDestroySeconds: parseSeconds(process.env.BOXD_AUTO_DESTROY_SECONDS, 3600),
  };
}

export function getMeiliSearchConfig() {
  return {
    host: process.env.MEILI_HTTP_ADDR || "http://localhost:7700",
    apiKey: process.env.MEILI_MASTER_KEY || null,
  };
}

export function getServerPort(): number {
  const port = process.env.PORT || process.env.MCP_SERVER_PORT;
  return port ? parseInt(port, 10) : 3003;
}

export function getRegistryBaseUrl(): string {
  const baseUrl = process.env.REGISTRY_BASE_URL;
  if (baseUrl) {
    return baseUrl.replace(/\/$/, "");
  }
  const port = getServerPort();
  return `http://localhost:${port}`;
}

export function isSearchEnabled(): boolean {
  return process.env.ENABLE_SEARCH === "true";
}
