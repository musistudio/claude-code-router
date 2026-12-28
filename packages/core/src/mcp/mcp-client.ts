import { randomUUID } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
export type JsonRpcRequest = {
  error?: {
    code?: number;
    message?: string;
  };
  id?: null | number | string;
  jsonrpc?: string;
  method?: string;
  params?: unknown;
  result?: unknown;
};

type GatewayMcpServerBaseConfig = {
  label?: string;
  name: string;
  protocolVersion?: string;
  requestTimeoutMs?: number;
  startupTimeoutMs?: number;
  transport: "stdio" | "streamable-http" | "sse";
};

type GatewayMcpStdioServerConfig = GatewayMcpServerBaseConfig & {
  args?: string[];
  command: string;
  cwd?: string;
  env?: Record<string, string>;
  stdioMessageMode?: "content-length" | "newline-json";
  transport: "stdio";
};

type GatewayMcpRemoteServerConfig = GatewayMcpServerBaseConfig & {
  apiKey?: string;
  apiKeyEnv?: string;
  headers?: Record<string, string>;
  transport: "streamable-http" | "sse";
  url: string;
};

export type GatewayMcpServerConfig = GatewayMcpStdioServerConfig | GatewayMcpRemoteServerConfig;

export type ToolDefinition = {
  annotations?: { readOnlyHint?: boolean };
  description?: string;
  inputSchema?: Record<string, unknown>;
  name: string;
  outputSchema?: Record<string, unknown>;
  tags?: string[];
  title?: string;
};

export type McpClient = {
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
  listTools(): Promise<ToolDefinition[]>;
};

type PendingRequest = {
  reject: (error: Error) => void;
  resolve: (message: JsonRpcRequest) => void;
  timer: ReturnType<typeof setTimeout>;
};

export const protocolVersion = "2024-11-05";
export const toolHubServerName = "miwu-toolhub";
export const defaultRequestTimeoutMs = 60_000;
export function createMcpClient(value: unknown): McpClient | undefined {
  const server = normalizeServerConfig(value);
  if (!server) return undefined;
  return server.transport === "stdio" ? new StdioMcpClient(server)
    : server.transport === "sse" ? new SseMcpClient(server) : new HttpMcpClient(server);
}

class SseMcpClient implements McpClient {
  private endpointUrl = "";
  private initialized = false;
  private nextId = 1;
  private openPromise: Promise<void> | undefined;
  private readonly pending = new Map<string, PendingRequest>();
  private streamAbort: AbortController | undefined;
  private streamBuffer = "";

  constructor(private readonly server: GatewayMcpRemoteServerConfig) {}

  async listTools(): Promise<ToolDefinition[]> {
    await this.ensureInitialized();
    return listToolPages(params => this.request("tools/list", params));
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    await this.ensureInitialized();
    return this.request("tools/call", {
      name,
      arguments: args
    });
  }

  async close(): Promise<void> {
    this.initialized = false;
    this.endpointUrl = "";
    this.streamAbort?.abort();
    this.streamAbort = undefined;
    this.streamBuffer = "";
    this.rejectAll(new Error(`MCP SSE client closed: ${this.server.name}`));
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) {
      return;
    }
    await this.ensureStream();
    await this.request("initialize", {
      capabilities: {},
      clientInfo: { name: toolHubServerName, version: "1.0.0" },
      protocolVersion: this.server.protocolVersion || protocolVersion
    }, this.server.startupTimeoutMs);
    await this.notification("notifications/initialized", {}).catch(() => undefined);
    this.initialized = true;
  }

  private async ensureStream(): Promise<void> {
    if (this.endpointUrl) {
      return;
    }
    if (!this.openPromise) {
      this.openPromise = this.openStream().finally(() => {
        this.openPromise = undefined;
      });
    }
    await this.openPromise;
  }

  private async openStream(): Promise<void> {
    const controller = new AbortController();
    this.streamAbort = controller;
    const opening = setTimeout(() => controller.abort(), this.server.startupTimeoutMs ?? defaultRequestTimeoutMs);
    const response = await fetch(this.server.url, {
      redirect: "error",
      headers: this.headers(false),
      method: "GET",
      signal: controller.signal
    }).finally(() => clearTimeout(opening));
    if (!response.ok || !response.body) {
      throw new Error(`MCP SSE stream failed (${this.server.name}): ${response.status}`);
    }

    let resolveEndpoint: () => void = () => {};
    let rejectEndpoint: (error: Error) => void = () => {};
    const endpointReady = new Promise<void>((resolve, reject) => {
      resolveEndpoint = resolve;
      rejectEndpoint = reject;
    });
    const timeout = setTimeout(() => {
      rejectEndpoint(new Error(`MCP SSE endpoint timed out (${this.server.name}).`));
      controller.abort();
    }, this.server.startupTimeoutMs ?? defaultRequestTimeoutMs);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    void (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          this.streamBuffer += decoder.decode(value, { stream: true });
          this.streamBuffer = consumeSseEvents(this.streamBuffer, (event) => {
            if (event.event === "endpoint") {
              const endpoint = new URL(event.data.trim(), this.server.url);
              if (endpoint.origin !== new URL(this.server.url).origin || endpoint.username || endpoint.password)
                throw new Error("MCP message endpoint must use the configured origin.");
              this.endpointUrl = endpoint.href;
              clearTimeout(timeout);
              resolveEndpoint();
              return;
            }
            this.routeSseMessage(event.data);
          });
        }
        throw new Error("MCP SSE stream closed: " + this.server.name);
      } catch (error) {
        clearTimeout(timeout);
        rejectEndpoint(toError(error));
        controller.abort();
        if (controller === this.streamAbort) {
          this.endpointUrl = "";
          this.initialized = false;
          this.streamBuffer = "";
          this.rejectAll(toError(error));
        }
      }
    })();

    await endpointReady;
  }

  private request(method: string, params: Record<string, unknown>, timeoutMs = this.server.requestTimeoutMs): Promise<unknown> {
    return this.ensureStream().then(async () => {
      const id = this.nextId++;
      const message = {
        id,
        jsonrpc: "2.0",
        method,
        params
      };
      const pending = new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(String(id));
          reject(new Error(`MCP SSE request timed out (${this.server.name}): ${method}`));
        }, timeoutMs ?? defaultRequestTimeoutMs);
        this.pending.set(String(id), {
          reject,
          resolve: (response) => {
            if (isRecord(response.error)) {
              reject(new Error(String(response.error.message ?? "MCP request failed.")));
              return;
            }
            resolve(response.result);
          },
          timer
        });
      });
      try {
        return await Promise.all([this.post(message), pending]).then(([, result]) => result);
      } finally {
        clearTimeout(this.pending.get(String(id))?.timer);
        this.pending.delete(String(id));
      }
    });
  }

  private async notification(method: string, params: Record<string, unknown>): Promise<void> {
    await this.ensureStream();
    await this.post({ jsonrpc: "2.0", method, params });
  }

  private async post(message: Record<string, unknown>): Promise<void> {
    const response = await fetch(this.endpointUrl, {
      body: JSON.stringify(message),
      redirect: "error",
      signal: AbortSignal.timeout(this.server.requestTimeoutMs ?? defaultRequestTimeoutMs),
      headers: this.headers(true),
      method: "POST"
    });
    if (!response.ok) {
      throw new Error(`MCP SSE post failed (${this.server.name}): ${response.status}`);
    }
  }

  private headers(json: boolean): Headers {
    const headers = new Headers({
      ...(json ? { "content-type": "application/json" } : {}),
      ...(this.server.headers ?? {})
    });
    const apiKey = this.server.apiKey || (this.server.apiKeyEnv ? process.env[this.server.apiKeyEnv] : "");
    if (apiKey && !headers.has("authorization")) {
      headers.set("authorization", `Bearer ${apiKey}`);
    }
    return headers;
  }

  private routeSseMessage(text: string): void {
    let message: JsonRpcRequest;
    try {
      message = JSON.parse(text) as JsonRpcRequest;
    } catch {
      return;
    }
    const key = message.id === undefined || message.id === null ? "" : String(message.id);
    const pending = key ? this.pending.get(key) : undefined;
    if (!pending) {
      return;
    }
    this.pending.delete(key);
    clearTimeout(pending.timer);
    pending.resolve(message);
  }

  private rejectAll(error: Error): void {
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    this.pending.clear();
  }
}

class HttpMcpClient implements McpClient {
  private initialized = false;
  private sessionId = "";

  constructor(private readonly server: GatewayMcpRemoteServerConfig) {}

  async listTools(): Promise<ToolDefinition[]> {
    await this.ensureInitialized();
    return listToolPages(params => this.request("tools/list", params));
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    await this.ensureInitialized();
    return this.request("tools/call", {
      name,
      arguments: args
    });
  }

  async close(): Promise<void> {
    this.initialized = false;
    this.sessionId = "";
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) {
      return;
    }
    await this.request("initialize", {
      capabilities: {},
      clientInfo: { name: toolHubServerName, version: "1.0.0" },
      protocolVersion: this.server.protocolVersion || protocolVersion
    }, this.server.startupTimeoutMs);
    await this.notification("notifications/initialized", {}).catch(() => undefined);
    this.initialized = true;
  }

  private async notification(method: string, params: Record<string, unknown>): Promise<void> {
    await this.frame({ jsonrpc: "2.0", method, params }, this.server.requestTimeoutMs, true);
  }

  private async request(method: string, params: Record<string, unknown>, timeoutMs = this.server.requestTimeoutMs): Promise<unknown> {
    const response = await this.frame({
      id: randomUUID(),
      jsonrpc: "2.0",
      method,
      params
    }, timeoutMs, false);
    if (!isRecord(response)) {
      throw new Error(`Invalid MCP response from ${this.server.name}.`);
    }
    if (isRecord(response.error)) {
      throw new Error(`MCP request failed (${this.server.name}): ${String(response.error.message ?? "Unknown error")}`);
    }
    return response.result;
  }

  private async frame(request: Record<string, unknown>, timeoutMs = defaultRequestTimeoutMs, notification: boolean): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = new Headers({
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        ...(this.server.headers ?? {})
      });
      const apiKey = this.server.apiKey || (this.server.apiKeyEnv ? process.env[this.server.apiKeyEnv] : "");
      if (apiKey && !headers.has("authorization")) {
        headers.set("authorization", `Bearer ${apiKey}`);
      }
      if (this.sessionId) {
        headers.set("mcp-session-id", this.sessionId);
      }
      const response = await fetch(this.server.url, {
        body: JSON.stringify(request),
        redirect: "error",
        headers,
        method: "POST",
        signal: controller.signal
      });
      this.sessionId = response.headers.get("mcp-session-id") || response.headers.get("x-mcp-session-id") || this.sessionId;
      if (notification && response.status === 204) {
        return undefined;
      }
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`MCP HTTP request failed (${this.server.name}): ${response.status} ${text.slice(0, 300)}`);
      }
      if (!text.trim()) {
        return undefined;
      }
      return parseHttpJsonRpcResponse(text);
    } finally {
      clearTimeout(timer);
    }
  }
}

class StdioMcpClient implements McpClient {
  private child: ChildProcessWithoutNullStreams | undefined;
  private initialized = false;
  private nextId = 1;
  private readonly pending = new Map<string, PendingRequest>();
  private stdoutBuffer = Buffer.alloc(0);

  constructor(private readonly server: GatewayMcpStdioServerConfig) {}

  async listTools(): Promise<ToolDefinition[]> {
    await this.ensureInitialized();
    return listToolPages(params => this.request("tools/list", params, this.server.requestTimeoutMs));
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    await this.ensureInitialized();
    return this.request("tools/call", {
      name,
      arguments: args
    }, this.server.requestTimeoutMs);
  }

  async close(): Promise<void> {
    this.initialized = false;
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error(`MCP stdio client closed: ${this.server.name}`));
    }
    this.pending.clear();
    if (this.child && !this.child.killed) {
      this.child.kill();
    }
    this.child = undefined;
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) {
      return;
    }
    this.ensureChild();
    await this.request("initialize", {
      capabilities: {},
      clientInfo: { name: toolHubServerName, version: "1.0.0" },
      protocolVersion: this.server.protocolVersion || protocolVersion
    }, this.server.startupTimeoutMs);
    this.notify("notifications/initialized", {});
    this.initialized = true;
  }

  private ensureChild(): ChildProcessWithoutNullStreams {
    if (this.child) {
      return this.child;
    }
    // Discovery credentials and the other servers' configurations belong to
    // the parent process, never to a child MCP server.
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      !key.startsWith("TOOLHUB_") && key !== "MIWU_DIRECT_MCP_SERVER"
    ));
    const child = spawn(this.server.command, this.server.args ?? [], {
      cwd: this.server.cwd || undefined,
      env: {
        ...inherited,
        ...(this.server.env ?? {})
      },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    }) as ChildProcessWithoutNullStreams;
    child.stdout.on("data", (chunk: Buffer) => this.readStdout(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8").trim();
      if (text) {
        console.error(`[MCP backend ${this.server.name}] ${text}`);
      }
    });
    child.on("error", (error) => this.rejectAll(error));
    child.on("exit", (code, signal) => {
      this.initialized = false;
      this.child = undefined;
      this.rejectAll(new Error(`MCP server exited (${this.server.name}): ${signal ?? code ?? "unknown"}`));
    });
    this.child = child;
    return child;
  }

  private request(method: string, params: Record<string, unknown>, timeoutMs = defaultRequestTimeoutMs): Promise<unknown> {
    const id = this.nextId++;
    const message = {
      id,
      jsonrpc: "2.0",
      method,
      params
    };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(String(id));
        reject(new Error(`MCP stdio request timed out (${this.server.name}): ${method}`));
      }, timeoutMs);
      this.pending.set(String(id), {
        reject,
        resolve: (response) => {
          if (isRecord(response.error)) {
            reject(new Error(String(response.error.message ?? "MCP request failed.")));
            return;
          }
          resolve(response.result);
        },
        timer
      });
      this.write(message);
    });
  }

  private notify(method: string, params: Record<string, unknown>): void {
    this.write({ jsonrpc: "2.0", method, params });
  }

  private write(message: Record<string, unknown>): void {
    const child = this.ensureChild();
    const text = JSON.stringify(message);
    if (this.server.stdioMessageMode === "newline-json") {
      child.stdin.write(`${text}\n`);
      return;
    }
    child.stdin.write(`Content-Length: ${Buffer.byteLength(text, "utf8")}\r\n\r\n${text}`);
  }

  private readStdout(chunk: Buffer): void {
    this.stdoutBuffer = Buffer.concat([this.stdoutBuffer, chunk]);
    if (this.server.stdioMessageMode === "newline-json") {
      this.drainNewlineJsonStdout();
    } else {
      this.drainContentLengthStdout();
    }
  }

  private drainContentLengthStdout(): void {
    while (true) {
      const headerEnd = this.stdoutBuffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const headerText = this.stdoutBuffer.subarray(0, headerEnd).toString("utf8");
      const lengthMatch = headerText.match(/content-length:\s*(\d+)/i);
      if (!lengthMatch) {
        this.stdoutBuffer = this.stdoutBuffer.subarray(headerEnd + 4);
        continue;
      }
      const contentLength = Number(lengthMatch[1]);
      const messageStart = headerEnd + 4;
      const messageEnd = messageStart + contentLength;
      if (this.stdoutBuffer.length < messageEnd) return;
      const text = this.stdoutBuffer.subarray(messageStart, messageEnd).toString("utf8");
      this.stdoutBuffer = this.stdoutBuffer.subarray(messageEnd);
      this.routeMessage(text);
    }
  }

  private drainNewlineJsonStdout(): void {
    while (true) {
      const newline = this.stdoutBuffer.indexOf("\n");
      if (newline < 0) return;
      const text = this.stdoutBuffer.subarray(0, newline).toString("utf8").trim();
      this.stdoutBuffer = this.stdoutBuffer.subarray(newline + 1);
      if (text) {
        this.routeMessage(text);
      }
    }
  }

  private routeMessage(text: string): void {
    let message: JsonRpcRequest;
    try {
      message = JSON.parse(text) as JsonRpcRequest;
    } catch {
      return;
    }
    const key = message.id === undefined || message.id === null ? "" : String(message.id);
    const pending = key ? this.pending.get(key) : undefined;
    if (!pending) {
      return;
    }
    this.pending.delete(key);
    clearTimeout(pending.timer);
    pending.resolve(message);
  }

  private rejectAll(error: Error): void {
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    this.pending.clear();
  }
}

export function normalizeServerConfig(value: unknown): GatewayMcpServerConfig | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const rawTransport = typeof value.transport === "string" ? value.transport : typeof value.type === "string" ? value.type : "";
  const normalizedTransport = rawTransport.toLowerCase().replace(/_/g, "-");
  const transport = normalizedTransport === "streamable-http" || normalizedTransport === "streamablehttp" || normalizedTransport === "http"
    ? "streamable-http"
    : normalizedTransport === "sse"
      ? "sse"
      : "stdio";
  const name = typeof value.name === "string" && value.name.trim() ? value.name.trim() : "";
  if (!name) {
    return undefined;
  }
  const base = {
    label: typeof value.label === "string" && value.label.trim() ? value.label.trim() : undefined,
    name,
    protocolVersion: typeof value.protocolVersion === "string" ? value.protocolVersion : protocolVersion,
    requestTimeoutMs: normalizeTimeout(value.requestTimeoutMs, defaultRequestTimeoutMs),
    startupTimeoutMs: normalizeTimeout(value.startupTimeoutMs, defaultRequestTimeoutMs),
    transport
  };
  if (transport !== "stdio") {
    const url = typeof value.url === "string" && value.url.trim() ? value.url.trim() : "";
    if (!url) {
      return undefined;
    }
    return {
      ...base,
      apiKey: typeof value.apiKey === "string" ? value.apiKey : undefined,
      apiKeyEnv: typeof value.apiKeyEnv === "string" ? value.apiKeyEnv : undefined,
      headers: isStringRecord(value.headers) ? value.headers : {},
      transport,
      url
    };
  }
  const command = typeof value.command === "string" && value.command.trim() ? value.command.trim() : "";
  if (!command) {
    return undefined;
  }
  return {
    ...base,
    args: Array.isArray(value.args) ? value.args.filter((item): item is string => typeof item === "string") : [],
    command,
    cwd: typeof value.cwd === "string" && value.cwd.trim() ? value.cwd.trim() : undefined,
    env: isStringRecord(value.env) ? value.env : {},
    stdioMessageMode: value.stdioMessageMode === "content-length" ? "content-length" : "newline-json",
    transport
  };
}

async function listToolPages(request: (params: Record<string, unknown>) => Promise<unknown>) {
  const cursors = new Set<string>();
  const tools: ToolDefinition[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await request(cursor === undefined ? {} : { cursor });
    tools.push(...normalizeToolList(page));
    if (!isRecord(page) || page.nextCursor == null || page.nextCursor === "") return tools;
    if (typeof page.nextCursor !== "string" || cursors.has(page.nextCursor) || cursors.size >= 31 || tools.length >= 4096)
      throw new Error("Invalid or excessive MCP tool pagination.");
    cursor = page.nextCursor;
    cursors.add(cursor);
  }
}

function normalizeToolList(value: unknown): ToolDefinition[] {
  const tools = isRecord(value) && Array.isArray(value.tools) ? value.tools : [];
  const result: ToolDefinition[] = [];
  for (const tool of tools) {
    if (!isRecord(tool) || typeof tool.name !== "string" || !tool.name.trim()) {
      continue;
    }
    result.push({
      ...(isRecord(tool.annotations) && typeof tool.annotations.readOnlyHint === "boolean" &&
        { annotations: { readOnlyHint: tool.annotations.readOnlyHint } }),
      description: typeof tool.description === "string" ? tool.description : "",
      inputSchema: normalizeInputSchema(tool.inputSchema ?? tool.input_schema),
      name: tool.name.trim(),
      outputSchema: normalizeOptionalSchema(tool.outputSchema ?? tool.output_schema),
      tags: Array.isArray(tool.tags) ? tool.tags.filter((tag): tag is string => typeof tag === "string") : undefined,
      title: typeof tool.title === "string" && tool.title.trim() ? tool.title.trim() : undefined
    });
  }
  return result;
}

function normalizeInputSchema(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : { type: "object", properties: {} };
}

export function normalizeOptionalSchema(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

function parseHttpJsonRpcResponse(text: string): unknown {
  if (/^event:/m.test(text) || /^data:/m.test(text)) {
    const events = text.split(/\n\n+/);
    for (const event of events) {
      const data = event
        .split(/\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice("data:".length).trim())
        .join("\n");
      if (!data) continue;
      try {
        return JSON.parse(data) as unknown;
      } catch {
        continue;
      }
    }
  }
  return JSON.parse(text) as unknown;
}

function consumeSseEvents(buffer: string, handle: (event: { data: string; event: string }) => void): string {
  let offset = 0;
  for (;;) {
    const nextMatch = /\r?\n\r?\n/.exec(buffer.slice(offset));
    if (!nextMatch || nextMatch.index < 0) {
      return buffer.slice(offset);
    }
    const next = offset + nextMatch.index;
    const raw = buffer.slice(offset, next);
    offset = next + nextMatch[0].length;
    let event = "message";
    const data: string[] = [];
    for (const line of raw.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        event = line.slice("event:".length).trim() || "message";
      } else if (line.startsWith("data:")) {
        data.push(line.slice("data:".length).trimStart());
      }
    }
    if (data.length > 0 || event !== "message") {
      handle({ data: data.join("\n"), event });
    }
  }
}

function normalizeTimeout(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? Math.min(Math.max(Math.floor(parsed), 100), 600_000) : fallback;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === "string");
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
