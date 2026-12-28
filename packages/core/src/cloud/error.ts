import type { CloudProblem } from "@miwu/core/contracts/cloud";

export class CloudError extends Error {
  constructor(readonly code: CloudProblem, message: string) {
    super(message);
  }
}
