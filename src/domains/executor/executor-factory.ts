import { getSandboxProvider, isToolExecutionEnabled } from "../../shared/config/environment";
import type { MCPSandboxProvider } from "../sandbox/sandbox-types";
import { VALID_SANDBOX_PROVIDERS } from "../sandbox/sandbox-types";
import { DisabledExecutor } from "./disabled-executor";
import { ExecutionPolicyError } from "./execution-policy-error";
import type { ToolExecutor } from "./executor-types";
import { LocalExecutor } from "./local-executor";
import { SandboxExecutor } from "./sandbox-executor";
/**
 * Executor Factory
 * Creates appropriate executor based on sandbox provider configuration
 */
// biome-ignore lint/complexity/noStaticOnlyClass: Factory pattern
export class ExecutorFactory {
  /**
   * Validate if the provided sandbox provider is valid
   */
  private static isValidProvider(provider: unknown): provider is MCPSandboxProvider {
    return VALID_SANDBOX_PROVIDERS.includes(provider as MCPSandboxProvider);
  }
  /**
   * Create executor with optional provider override.
   * - TOOL_EXECUTION_ENABLED=false → every execution is refused.
   * - When the configured provider is a sandbox, a request may pick another sandbox
   *   provider but can never downgrade to LOCAL (host) execution.
   */
  static create(overrideProvider?: MCPSandboxProvider): ToolExecutor {
    if (!isToolExecutionEnabled()) {
      return new DisabledExecutor();
    }
    const configuredProvider = getSandboxProvider();
    const provider = ExecutorFactory.isValidProvider(overrideProvider)
      ? overrideProvider
      : configuredProvider;
    if (provider === "LOCAL" && configuredProvider !== "LOCAL") {
      throw new ExecutionPolicyError(
        `LOCAL execution is not allowed: this instance is configured to use the ${configuredProvider} sandbox.`,
      );
    }
    if (provider === "LOCAL") {
      console.log("[ExecutorFactory] Creating LocalExecutor");
      return new LocalExecutor();
    }
    console.log(`[ExecutorFactory] Creating SandboxExecutor with provider: ${provider}`);
    return new SandboxExecutor(provider);
  }
}
