import { lookup } from "node:dns";
import { get as httpGet, type IncomingMessage } from "node:http";
import { get as httpsGet } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { parse, type DefaultTreeAdapterTypes } from "parse5";

const byteLimit = 2 * 1024 * 1024;
export const pageLimit = 256_000;

export function readableUrl(url: URL) {
  return ["http:", "https:"].includes(url.protocol) && url.href.length <= 2048 &&
    !url.username && !url.password && !url.port && !isIP(url.hostname.replace(/^\[|\]$/g, "")) &&
    url.hostname.replace(/\.$/, "").includes(".") &&
    !/(?:^|\.)(?:local|internal|localhost|lan|home\.arpa|onion)\.?$/i.test(url.hostname) &&
    ![...url.searchParams.keys()].some(key =>
      /(?:^|[-_])(?:api[_-]?key|key|password|secret|token|signature|sig|credential|authorization)$/i.test(key));
}

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["168.63.129.16", 32], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]
] as const) blocked.addSubnet(net, bits);
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const)
  blocked.addSubnet(net, bits, "ipv6");

export function publicAddress(address: string) {
  if (isIP(address) === 4) return !blocked.check(address);
  return isIP(address) === 6 && !address.includes("%") && globalV6.check(address, "ipv6") && !blocked.check(address, "ipv6");
}

// Validate the complete DNS answer inside the socket lookup, returning only
// a checked address. No second lookup, connection pool, proxy or cookies.
const lookupPublic: LookupFunction = (hostname, _, callback) => {
  lookup(hostname, { all: true, order: "ipv4first" }, (error, addresses) => {
    if (error || !addresses.length || addresses.some(item => !publicAddress(item.address))) {
      callback(error || new Error("Address not allowed"), "", 0);
      return;
    }
    callback(null, addresses[0].address, addresses[0].family);
  });
};

function requestPage(url: URL, signal: AbortSignal) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const get = url.protocol === "https:" ? httpsGet : httpGet;
    const options = {
      signal, lookup: lookupPublic, autoSelectFamily: false, agent: false,
      headers: { accept: "text/html, text/plain, text/markdown, application/xhtml+xml", "accept-encoding": "identity",
        "user-agent": "miwu-ToolHub/1.0" }
    };
    get(url, options, resolve).on("error", reject);
  });
}

const skip = new Set("script style template noscript iframe object svg canvas nav aside footer form button dialog audio video".split(" "));
const block = new Set("article main section header h1 h2 h3 h4 h5 h6 div p li tr td th br hr pre blockquote dl dd dt figure figcaption".split(" "));

export function extractPage(markup: string, html: boolean, fallbackTitle: string) {
  if (!html) return { title: fallbackTitle, content: markup.trim().slice(0, pageLimit) };
  const text: string[] = [];
  const main: string[] = [];
  let title = "";
  function walk(node: DefaultTreeAdapterTypes.Node, depth: number, primary: boolean) {
    if (depth > 192) return;
    if ("value" in node) {
      const value = node.value.replace(/\s+/gu, " ");
      text.push(value);
      if (primary) main.push(value);
      return;
    }
    if (!("childNodes" in node)) return;
    const tag = node.nodeName;
    if (skip.has(tag)) return;
    if (tag === "title") {
      const first = node.childNodes[0];
      if (!title && first && "value" in first) title = first.value.trim().slice(0, 300);
      return;
    }
    if ("attrs" in node) {
      if (node.attrs.some(a => a.name === "hidden" || (a.name === "aria-hidden" && a.value === "true") ||
        (a.name === "style" && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(a.value)))) return;
      primary ||= tag === "article" || tag === "main" || node.attrs.some(a => a.name === "role" && a.value === "main");
    }
    const boundary = () => {
      if (!block.has(tag)) return;
      text.push("\n");
      if (primary) main.push("\n");
    };
    boundary();
    for (const child of node.childNodes) walk(child, depth + 1, primary);
    boundary();
  }
  walk(parse(markup), 0, false);
  const content = (main.join("").trim() || text.join("")).split("\n").map(line => line.trim()).filter(Boolean).join("\n");
  return { title: title || fallbackTitle, content: content.slice(0, pageLimit) };
}

export async function readPublicPage(initial: URL, permits: (url: URL) => boolean, signal: AbortSignal) {
  let url = initial;
  for (let hop = 0; hop <= 3; hop++) {
    signal.throwIfAborted();
    if (!readableUrl(url) || !permits(url)) throw new Error("URL not allowed");
    const response = await requestPage(url, signal);
    try {
      const { statusCode = 0, headers } = response;
      if ([301, 302, 303, 307, 308].includes(statusCode) && headers.location) {
        const next = new URL(headers.location, url);
        if (url.protocol === "https:" && next.protocol !== "https:") throw new Error("Insecure redirect");
        url = next;
        continue;
      }
      const mime = headers["content-type"] || "";
      if (statusCode !== 200 || !/^(?:text\/(?:html|plain|markdown)|application\/xhtml\+xml)\s*(?:;|$)/i.test(mime) ||
          Number(headers["content-length"]) > byteLimit || (headers["content-encoding"] || "identity") !== "identity")
        throw new Error("Unsupported web response");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of response) {
        size += chunk.length;
        if (size > byteLimit) throw new Error("Page too large");
        chunks.push(chunk);
      }
      const encoding = /charset\s*=\s*["']?([^"';\s]+)/i.exec(mime)?.[1] || "utf-8";
      return extractPage(new TextDecoder(encoding).decode(Buffer.concat(chunks)), /html/i.test(mime.split(";")[0]), url.hostname);
    } finally {
      response.destroy();
    }
  }
  throw new Error("Too many redirects");
}

// Return bounded literal matches even when the hit is beyond open_page's preview.
export function findInPage(content: string, pattern: string) {
  const matches = [];
  const escaped = pattern.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  for (const { index } of content.matchAll(new RegExp(escaped, "giu"))) {
    matches.push({ offset: index, text: content.slice(Math.max(0, index - 160), index + pattern.length + 160) });
    if (matches.length === 10) break;
  }
  return matches;
}
