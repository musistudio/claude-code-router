export type Scope = "auth" | "account" | "model" | "endpoint";
export type Failure = { reason: string; next: "stop" | "account" | "model"; scope?: Scope; until?: number };

export function classify(status: number, headers: Headers, code: string, now: number): Failure {
  if (status === 429 || code === "usage_limit_reached" || code === "insufficient_quota" || status === 402) {
    const local = headers.get("x-ratelimit-scope") === "model" || code === "model_rate_limit_exceeded";
    const retry = headers.get("retry-after")?.trim() ?? "";
    const after = /^\d+(\.\d+)?$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry);
    const reset = Number(headers.get("x-ratelimit-reset"));
    const until = Math.max(Number.isFinite(after) ? after : 0,
      Number.isFinite(reset) && reset > 1e9 ? reset * (reset < 1e12 ? 1000 : 1) : 0);
    const exhausted = status === 402 || code === "insufficient_quota";
    return { next: "account", scope: local ? "model" : "account",
      reason: exhausted ? "balance_exhausted" : local ? "model_limit" : until > now ? "vendor_retry_after" : "rate_limit",
      until: until > now && until < 8640000000000000 ? until : exhausted ? Infinity : undefined };
  }
  if (status === 401 || (status === 403 && code === "account_disabled"))
    return { scope: "auth", reason: "credential_invalid", next: "account", until: Infinity };
  if (status === 403 && code === "model_access_denied")
    return { scope: "model", reason: "model_denied", next: "account", until: now + 60000 };
  if ([400,404,413,422].includes(status) && ["model_not_found", "unsupported_model", "unsupported_capability"].includes(code))
    return { reason: "model_incompatible", next: "model" };
  if (status >= 500 || status === 408)
    return { reason: "upstream_unavailable", scope: "endpoint", next: "model", until: now + 3000 };
  return { reason: "request_rejected", next: "stop" };
}

type VendorError = { type?: string; code?: string | number; status?: string; resets_at?: unknown; resets_in_seconds?: unknown };
function resetHeaders(error: VendorError | undefined, headers: Headers, now: number) {
  const absolute = Number(error?.resets_at);
  const relative = Number(error?.resets_in_seconds);
  const reset = absolute > 1e9 ? absolute : relative > 0 ? now / 1000 + relative : 0;
  if (reset && !headers.has("x-ratelimit-reset")) headers.set("x-ratelimit-reset", String(reset));
}

export function streamLimit(event: { type?: unknown; code?: unknown; error?: VendorError; response?: { error?: VendorError } }, now: number) {
  const error = event?.error ?? event?.response?.error ??
    (event?.type === "error" && typeof event.code === "string" ? { code: event.code } : undefined);
  const code = error?.code ?? error?.type;
  if (code === 429 || error?.status === "RESOURCE_EXHAUSTED") return classify(429, new Headers(), "rate_limit_exceeded", now);
  if (typeof code !== "string" || !["insufficient_quota", "usage_limit_reached", "rate_limit_exceeded", "rate_limit_error", "model_rate_limit_exceeded"].includes(code)) return;
  const headers = new Headers();
  resetHeaders(error, headers, now);
  return classify(429, headers, code, now);
}

// Bound both time and bytes when inspecting a cloned vendor response.
async function errorCode(response: Response, headers: Headers, now: number) {
  if (![400, 402, 403, 404, 413, 422, 429].includes(response.status) || !response.body) return "";
  const reader = response.clone().body!.getReader();
  let text = "";
  const timer = setTimeout(() => { void reader.cancel().catch(() => {}); }, 100);
  try {
    while (text.length < 16384) {
      const chunk = await reader.read();
      if (chunk.done) {
        const error = JSON.parse(text)?.error;
        resetHeaders(error, headers, now);
        return String(error?.code ?? error?.type ?? "");
      }
      if (chunk.value.length > 16384) break;
      text += Buffer.from(chunk.value).toString();
    }
  } catch { /* Unstructured errors use conservative HTTP defaults. */ }
  finally { clearTimeout(timer); void reader.cancel().catch(() => {}); }
  return "";
}

export async function classifyResponse(response: Response, now: number) {
  const headers = new Headers(response.headers);
  const code = await errorCode(response, headers, now);
  return classify(response.status, headers, code, now);
}

export type Result = { status: number; tokens?: number; output?: number; first?: number; failure?: Failure };
export class Meter {
  private input?: number;
  private output?: number;
  private total?: number;
  private failed = false;
  private limit?: Failure;
  private pending = "";
  private decoder = new TextDecoder();
  private first?: number;
  constructor(private readonly sse: boolean) {}

  read(chunk: Uint8Array) {
    this.first ??= Date.now();
    if (!this.sse && this.pending.length > 262144) return;
    this.pending += this.decoder.decode(chunk, { stream: true });
    if (!this.sse) return;
    const lines = this.pending.split("\n");
    this.pending = lines.pop()!.slice(-65536);
    for (const line of lines) if (line.startsWith("data:")) this.parse(line.slice(5));
  }

  private parse(data: string) {
    try {
      const json = JSON.parse(data);
      this.failed ||= ["error","response.failed"].includes(json.type) || !!json.error;
      if (this.failed) this.limit ??= streamLimit(json, Date.now());
      const usage = json.usage ?? json.response?.usage ?? json.message?.usage ?? json.usageMetadata;
      if (!usage) return;
      const token = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
      this.input = token(usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount) ?? this.input;
      this.output = token(usage.output_tokens ?? usage.completion_tokens ?? usage.candidatesTokenCount) ?? this.output;
      this.total = token(usage.total_tokens ?? usage.totalTokenCount) ?? this.total;
    } catch { /* Keep the reservation when usage is unavailable. */ }
  }

  finish(status: number): Result {
    if (this.pending) this.parse(this.pending.replace(/^data:/, ""));
    const tokens = this.total ?? (this.input != null && this.output != null ? this.input + this.output : undefined);
    if (this.limit) return { status: 429, failure: this.limit, tokens, first: this.first, output: this.output };
    return { status: this.failed ? 502 : status, tokens, first: this.first, output: this.output };
  }
}

export function observe(response: Response, settle: (result: Result) => void, signal?: AbortSignal) {
  if (!response.body) { settle({status: response.status}); return response; }
  const reader = response.body.getReader();
  const meter = new Meter(response.headers.get("content-type")?.includes("text/event-stream") === true);
  function finish(status: number) {
    signal?.removeEventListener("abort", abort);
    settle(meter.finish(status));
  }
  function abort() {
    finish(signal?.reason?.name === "TimeoutError" ? 504 : 499);
    void reader.cancel(signal?.reason).catch(() => {});
  }
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await reader.read();
        if (chunk.done) { finish(response.status); controller.close(); }
        else { meter.read(chunk.value); controller.enqueue(chunk.value); }
      } catch (error) { finish(signal?.aborted ? 499 : 502); controller.error(error); }
    },
    cancel(reason) {
      finish(499);
      return reader.cancel(reason);
    }
  }, { highWaterMark: 0 });
  return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers });
}
