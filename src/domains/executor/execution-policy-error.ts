/**
 * Raised when a request asks for tool execution that the deployment's
 * execution policy does not allow. Mapped to HTTP 403 by the API layer.
 */
export class ExecutionPolicyError extends Error {
  readonly status = 403;
  constructor(message: string) {
    super(message);
    this.name = "ExecutionPolicyError";
  }
}
