import { monotonicNowMs } from "@ccr/core/observability/stream-experience";

export class UpstreamResponseHeadersTimeout extends Error {
  constructor(message = "Upstream response headers did not arrive before the gateway deadline.") {
    super(message);
    this.name = "UpstreamResponseHeadersTimeout";
  }
}

export type UpstreamResponseHeaderBudget = { attemptTimeoutMs: number; deadlineMonoMs: number };

export function upstreamResponseHeaderBudget(startedAtMonoMs: number): UpstreamResponseHeaderBudget | undefined {
  const attempt = Number(process.env.CCR_ANTHROPIC_HEADER_TIMEOUT_MS);
  const total = Number(process.env.CCR_ANTHROPIC_HEADER_BUDGET_MS);
  if (!Number.isSafeInteger(attempt) || attempt <= 0 || !Number.isSafeInteger(total) || total < attempt || total > 2_147_483_647) return undefined;
  return { attemptTimeoutMs: attempt, deadlineMonoMs: startedAtMonoMs + total };
}

export function remainingHeaderBudgetMs(budget: UpstreamResponseHeaderBudget): number {
  return Math.floor(budget.deadlineMonoMs - monotonicNowMs());
}

export async function fetchBeforeResponseDeadline(
  fetchResponse: (signal: AbortSignal | undefined) => Promise<Response>,
  signal: AbortSignal | undefined,
  budget: UpstreamResponseHeaderBudget | undefined
): Promise<Response> {
  if (!budget) return fetchResponse(signal);
  const wait = Math.min(budget.attemptTimeoutMs, remainingHeaderBudgetMs(budget));
  if (wait <= 0) throw new UpstreamResponseHeadersTimeout("Gateway response-header budget exhausted.");
  const timeout = new AbortController();
  const reason = new UpstreamResponseHeadersTimeout(`Upstream response headers timed out after ${wait} ms.`);
  const combined = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
  const timer = setTimeout(() => timeout.abort(reason), wait);
  timer.unref?.();
  try {
    const response = await fetchResponse(combined);
    if (timeout.signal.aborted) {
      void response.body?.cancel().catch(() => {});
      throw reason;
    }
    return response;
  } catch (error) {
    if (timeout.signal.aborted && !signal?.aborted) throw reason;
    throw error;
  } finally {
    // Do not abort the response body once its headers have arrived.
    clearTimeout(timer);
  }
}
