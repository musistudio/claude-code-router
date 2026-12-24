import type { CloudProblem } from "@ccr/core/contracts/cloud";

export class CloudError extends Error {
  constructor(readonly code: CloudProblem, message: string) {
    super(message);
  }
}
