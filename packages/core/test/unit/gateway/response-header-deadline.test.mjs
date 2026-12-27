import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import test from "node:test";
import { fetchBeforeResponseDeadline, UpstreamResponseHeadersTimeout, upstreamResponseHeaderBudget } from "@ccr/core/gateway/upstream/response-header-deadline.ts";
import { monotonicNowMs } from "@ccr/core/observability/stream-experience.ts";

test("a successful response keeps streaming past both header deadlines and remains cancelable", async () => {
  const client = new AbortController();
  let signal;
  const response = await fetchBeforeResponseDeadline(async (s) => {
    signal = s;
    return new Response(new ReadableStream({
      async start(controller) {
        await sleep(55);
        if (s.aborted) controller.error(s.reason);
        else { controller.enqueue(new TextEncoder().encode("data: still streaming\n\n")); controller.close(); }
      }
    }));
  }, client.signal, { attemptTimeoutMs: 15, deadlineMonoMs: monotonicNowMs() + 30 });
  assert.match(await response.text(), /still streaming/);
  assert.equal(signal.aborted, false);
  client.abort(new Error("client disconnected"));
  assert.equal(signal.reason.message, "client disconnected");
});

test("an exhausted budget prevents another upstream request", async () => {
  await assert.rejects(() => fetchBeforeResponseDeadline(async () => {
    assert.fail("must not start an upstream attempt");
  }, undefined, { attemptTimeoutMs: 50, deadlineMonoMs: monotonicNowMs() - 1 }), UpstreamResponseHeadersTimeout);
});

test("header budget is opt-in and rejects invalid settings", (t) => {
  const keys = ["CCR_ANTHROPIC_HEADER_TIMEOUT_MS", "CCR_ANTHROPIC_HEADER_BUDGET_MS"];
  const old = keys.map(k => process.env[k]);
  t.after(() => keys.forEach((key, index) => {
    if (old[index] === undefined) delete process.env[key]; else process.env[key] = old[index];
  }));
  delete process.env[keys[0]];
  assert.equal(upstreamResponseHeaderBudget(4), undefined);
  process.env[keys[0]] = "50000";
  process.env[keys[1]] = "105000";
  assert.deepEqual(upstreamResponseHeaderBudget(4), { attemptTimeoutMs: 50_000, deadlineMonoMs: 105_004 });
  process.env[keys[1]] = "30000";
  assert.equal(upstreamResponseHeaderBudget(4), undefined);
});
