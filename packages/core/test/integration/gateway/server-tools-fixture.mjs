import { once } from "node:events";
import { createServer } from "node:http";
import { fixture } from "./tool-search-fixture.mjs";

export const page = "https://news.example.org/post";
export async function webSettings(t, webFetch = false) {
  const searches = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    searches.push(body);
    res.setHeader("content-type", "application/json");
    if (req.url === "/extract") return res.end(JSON.stringify({ results: [{ url: page, raw_content: "page-873" }] }));
    if (body.include_images) return res.end(JSON.stringify({ images: [
      { url: "https://img.example.org/1.png", source_url: page, description: "Photo 42" },
      { url: "https://img.example.org/1.png", description: "Repeat" },
      { url: "https://bad.test/2.png", source_url: page, description: "Unrelated" },
      { url: "file:///private", description: "Unsafe" }
    ] }));
    if (body.query === "error") return res.writeHead(503).end();
    res.end(JSON.stringify({ results: [
      { title: "Example", url: page, content: "news-42" },
      { title: "Bad", url: "https://notexample.org/post", content: "unrelated" },
      { title: "Bad", url: "javascript:alert(1)", content: "unsafe" }
    ] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = "http://127.0.0.1:" + server.address().port;
  const config = { mode: "auto", webFetch, webSearch: { provider: "tavily", env: {
    TAVILY_API_KEY: "test-search-secret", TAVILY_SEARCH_ENDPOINT: base + "/search", TAVILY_EXTRACT_ENDPOINT: base + "/extract"
  } } };
  return { config, searches };
}

export async function webFixture(t, choose, webFetch = false, discovery = false, configure) {
  const { config, searches } = await webSettings(t, webFetch);
  return { searches, ...await fixture(t, choose, [], config, discovery, configure) };
}

export function antigravityProfile(config) {
  config.profile.enabled = true;
  config.profile.profiles = [{ id: "agy", agent: "antigravity", enabled: true, scope: "global", name: "Agy", model: "mock/third" }];
  config.APIKEYS = [{ id: "profile:agy", key: "test-agy", name: "Agy", createdAt: new Date().toISOString() }];
}
