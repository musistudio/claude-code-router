import { supportsImageSearch } from "@miwu/core/contracts/mcp";
import { findInPage, pageLimit, readableUrl, readPublicPage } from "./server-tool-page";
import type { ToolHubServerTools } from "@miwu/core/contracts/app";
import type { BrowserWebSearchMcpIntegration, BrowserWebSearchProtocolResult as Result } from "../internal/shared";
import { isRecord, stringValue } from "../internal/value";
import { fetchJson, runConfiguredWebSearch } from "./hosted-web-search/discovery";

type Json = Record<string, unknown>;
export type WebTool = "web_search" | "image_search" | "web_fetch" | "find_in_page";
export type Page = { title: string; content: string };
export type WebOutcome = { kind: WebTool; input: string; pattern?: string; results: (Result & { matches?: ReturnType<typeof findInPage> })[]; error?: string };

function webUrl(value: string) {
  if (typeof value !== "string" || !value || value.length > 2048 || !URL.canParse(value)) return;
  const url = new URL(value);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return;
  return url;
}

function domains(value: unknown) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 100) throw new Error("Invalid domain list");
  return value.map(entry => {
    if (typeof entry !== "string" || !/^(?:\*\.)?[\w.-]+$/u.test(entry) || entry.length > 253)
      throw new Error("Invalid domain");
    const domain = entry.toLowerCase().replace(/^\*\./, "").replace(/\.$/, "");
    if (!domain || domain.startsWith(".") || domain.includes("..")) throw new Error("Invalid domain");
    return domain;
  });
}

export function webPolicy(declaration: Json) {
  // Source restrictions such as a client-only URL allowlist cannot be
  // represented by this backend. Reject them before any data can leave.
  if (declaration.url_sources != null) throw new Error("Unsupported URL source policy");
  if (declaration.external_web_access != null && typeof declaration.external_web_access !== "boolean")
    throw new Error("Invalid web access policy");
  const filters = declaration.filters;
  if (filters != null && (!isRecord(filters) || Object.keys(filters).some(key => !["allowed_domains", "blocked_domains"].includes(key))))
    throw new Error("Invalid search filters");
  const policy = isRecord(filters) ? filters : {};
  const allow = domains(declaration.allowed_domains ?? policy.allowed_domains);
  const block = domains(declaration.blocked_domains ?? policy.blocked_domains);
  if ((allow.length && block.length) || (filters && (declaration.allowed_domains || declaration.blocked_domains)) ||
      declaration.allowed_callers != null && (!Array.isArray(declaration.allowed_callers) || !declaration.allowed_callers.includes("direct")))
    throw new Error("Conflicting tool restrictions");
  return {
    live: declaration.external_web_access !== false,
    query(input: string) {
      const sites = allow.map(domain => "site:" + domain);
      return [input, sites.length > 1 ? "(" + sites.join(" OR ") + ")" : sites[0], ...block.map(d => "-site:" + d)].filter(Boolean).join(" ");
    },
    permits(url: URL) {
      const host = url.hostname.replace(/\.$/, "");
      const matches = (domain: string) => host === domain || host.endsWith("." + domain);
      return (!allow.length || allow.some(matches)) && !block.some(matches);
    },
    contentLimit: Math.min(16000, Math.max(1, Math.trunc(Number(declaration.max_content_tokens) || 4000)) * 4)
  };
}

export function providedUrls(request: Json) {
  const urls = new Set<string>();
  const collect = (text: unknown) => {
    if (typeof text !== "string") return;
    for (const match of text.matchAll(/https?:\/\/[^\s<>"'，。]+/gi)) {
      if (urls.size >= 128) break;
      const url = webUrl(match[0].replace(/[),.;\]]+$/, ""));
      if (url) urls.add(url.href);
    }
  };
  const input = request.messages ?? request.input;
  if (typeof input === "string") collect(input);
  else if (Array.isArray(input)) for (const item of input) {
    if (!isRecord(item) || item.role !== "user") continue;
    if (Array.isArray(item.content)) {
      for (const block of item.content) if (isRecord(block) && ["input_text", "text"].includes(String(block.type))) collect(block.text);
    } else collect(item.content);
  }
  return urls;
}

// One cache per running gateway. Cache-only tools never fall through to the
// network and cannot retrieve a different API key's results.
export class ServerToolWeb {
  private cache = new Map<string, { expires: number; results: Result[] }>();
  browserSearch?: BrowserWebSearchMcpIntegration["searchForToolHub"];

  readPage = readPublicPage;

  async execute(kind: WebTool, args: Json, settings: ToolHubServerTools, policy: ReturnType<typeof webPolicy>,
    owner: string, urls: Set<string>, signal: AbortSignal, count?: number, pages?: Map<string, Page>): Promise<WebOutcome> {
    const images = kind === "image_search";
    const input = stringValue(args[kind === "web_search" || images ? "query" : "url"]) ?? "";
    const pattern = kind === "find_in_page" ? stringValue(args.pattern) : undefined;
    const error = (code: string): WebOutcome => ({ kind, input: input.slice(0, 2048), pattern: pattern?.slice(0, 256), results: [], error: code });
    if (!input || input.length > 2048 || (kind === "find_in_page" && (!pattern || pattern.length > 256))) return error("invalid_tool_input");
    const { provider, env, timeoutMs = 30000 } = settings.webSearch;
    const resultCount = Math.min(settings.webSearch.resultCount ?? 5, count ?? 10);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    try {
      deadline.throwIfAborted();
      if (kind === "web_fetch" || kind === "find_in_page") {
        const url = webUrl(input);
        if (!url || !settings.webFetch || !policy.live || !urls.has(url.href) || !policy.permits(url) || !readableUrl(url))
          return error("url_not_allowed");
        let page = pages?.get(url.href);
        if (!page) {
          if (provider === "tavily" && settings.pageReader !== "builtin") {
            const key = env?.TAVILY_API_KEY || process.env.TAVILY_API_KEY;
            if (!key) return error("unavailable");
            const raw = await fetchJson(env?.TAVILY_EXTRACT_ENDPOINT || "https://api.tavily.com/extract", {
              method: "POST", signal: deadline, headers: { authorization: "Bearer " + key, "content-type": "application/json" },
              body: JSON.stringify({ urls: [url.href], format: "text" })
            });
            const item = isRecord(raw) && Array.isArray(raw.results) ? raw.results[0] : undefined;
            if (!isRecord(item) || typeof item.raw_content !== "string" ||
                webUrl(stringValue(item.url) ?? "")?.href !== url.href) return error("url_not_accessible");
            page = { title: url.hostname, content: item.raw_content.slice(0, pageLimit) };
          } else {
            page = await this.readPage(url, policy.permits, deadline);
          }
          deadline.throwIfAborted();
          if (!page.content.trim()) return error("url_not_accessible");
          pages?.set(url.href, page);
        }
        const evidence = pattern ? { matches: findInPage(page.content, pattern) } : { content: page.content.slice(0, policy.contentLimit) };
        return { kind, input, pattern, results: [{ url: url.href, title: page.title, ...evidence }] };
      }

      if (images && !supportsImageSearch(settings.webSearch)) return error("image_search_unavailable");
      const query = policy.query(input);
      const key = JSON.stringify([owner, provider, kind, query, input, resultCount]);
      if (!policy.live) {
        const hit = owner && this.cache.get(key);
        if (!hit || hit.expires < Date.now()) return error("cache_miss");
        const results = hit.results.filter(item => policy.permits(new URL(item.url)) &&
          (!item.imageUrl || policy.permits(new URL(item.imageUrl))));
        for (const item of results) urls.add(item.url);
        return { kind, input, results };
      }
      const raw = provider === "browser"
        ? (await this.browserSearch?.({ name: "toolhub", toolName: kind, env, query, resultCount, timeoutMs }))?.results
        : await runConfiguredWebSearch({ provider, query, env, images, count: resultCount, toolName: kind, timeoutMs, signal: deadline, requireCredentials: true });
      deadline.throwIfAborted();
      if (!raw) return error("unavailable");
      const results: Result[] = [];
      for (const item of raw) {
        const url = webUrl(item.url);
        if (!url || !policy.permits(url)) continue;
        const title = stringValue(item.title)?.slice(0, 300) || url.hostname;
        if (images) {
          const image = webUrl(item.imageUrl || "");
          if (!image || !readableUrl(url) || !readableUrl(image) || !policy.permits(image) ||
              results.some(r => r.imageUrl === image.href)) continue;
          const thumb = webUrl(item.thumbnailUrl || "");
          const thumbnailUrl = thumb && readableUrl(thumb) && policy.permits(thumb) ? thumb.href : undefined;
          results.push({ url: url.href, title, imageUrl: image.href, thumbnailUrl });
        } else {
          if (results.some(r => r.url === url.href)) continue;
          results.push({ url: url.href, title, snippet: stringValue(item.snippet)?.slice(0, 1200) });
        }
        urls.add(url.href);
        if (results.length >= resultCount) break;
      }
      if (owner && results.length) {
        if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(key, { results, expires: Date.now() + 15 * 60000 });
      }
      return { kind, input, results };
    } catch {
      signal.throwIfAborted();
      return error("unavailable");
    }
  }
}
