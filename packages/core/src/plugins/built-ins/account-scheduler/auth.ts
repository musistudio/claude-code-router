import type { AppConfig, GatewayProviderConfig } from "@miwu/core/contracts/app";
import { readKimiAuth, resolveKimiAuth, kimiAccessTokenExpired, kimiIdentityHeaders,
  type KimiOauthReference } from "@miwu/core/agents/local-providers/kimi";
import { localAgentProviderApiKey } from "@miwu/core/agents/local-providers/shared";
import { isRecord } from "@miwu/core/gateway/internal/value";
import { providerRuntimeId } from "@miwu/core/routing/model-registry";
import { providerCredentialRuntimeId } from "@miwu/core/providers/runtime-topology";
import { claudePoolId, claudeAccountId, claudeAccountBase, codexAccountBase, codexAccountId } from "@miwu/core/contracts/account-scheduler";
import { resolveCodex } from "./codex-account";
import { digest } from "./strategies";

type Kimi = { ref: KimiOauthReference; account: string; provider: string; base: string };
type Login = Kimi | { claude: string; account: string; base: string } | { codex: string; account: string; base: string };
const base = (provider: GatewayProviderConfig) =>
  (provider.api_base_url || provider.baseUrl || provider.baseurl || "").replace(/\/+$/, "");
const slot = (provider: GatewayProviderConfig, id: string) => JSON.stringify([provider.id || provider.name, id]);

// Kimi aliases point at an enabled import. Codex slots point at an isolated login.
// No file path, authorization server or destination can be supplied by a credential row.
export class Logins {
  private entries = new Map<string, Login>();

  configure(config: AppConfig) {
    const sources = new Map<string, Kimi>();
    for (const source of config.Providers) {
      if (source.enabled === false || !source.id || source.credentials?.length ||
          (source.api_key || source.apiKey || source.apikey) !== localAgentProviderApiKey) continue;
      const plugin = config.providerPlugins?.find(p => isRecord(p) && p.enabled !== false &&
        typeof p.key === "string" && p.key.startsWith("miwu-local-agent-") && p.key.includes("kimi-cli-oauth") &&
        [source.name, providerRuntimeId(source)].includes(String(p.providerName)));
      if (!isRecord(plugin) || !isRecord(plugin.kimiOauth)) continue;
      const { key, oauthHost } = plugin.kimiOauth;
      if (typeof key !== "string" || !/^(?:oauth\/)?[\w-]+[\w.-]*$/.test(key)) continue;
      if (oauthHost && oauthHost !== "https://auth.kimi.com") continue;
      const ref = { key, oauthHost: "https://auth.kimi.com" };
      const origin = base(source);
      if (origin !== "https://api.kimi.com/coding/v1") continue;
      const login = { ref, account: digest("kimi", key.replace(/^oauth\//, "")), provider: source.name, base: origin };
      sources.set(source.id, login);
      this.entries.set(slot(source, ""), login);
    }
    for (const provider of config.Providers) {
      if (provider.enabled === false) continue;
      if (provider.id === claudePoolId && (provider.type !== "anthropic_messages" || base(provider) !== claudeAccountBase ||
          provider.api_key || provider.apiKey || provider.apikey || !provider.credentials?.length ||
          provider.credentials.some(c => !claudeAccountId(c.authRef)) ||
          provider.capabilities?.some(c => c.type !== "anthropic_messages" || c.endpoint)))
        throw Error("Claude OAuth requires its managed Messages provider and isolated accounts.");
      for (const credential of provider.credentials ?? []) {
        if (!credential.authRef || credential.enabled === false) continue;
        const codex = codexAccountId(credential.authRef);
        const claude = claudeAccountId(credential.authRef);
        if (claude && provider.id !== claudePoolId) throw Error("Claude OAuth requires its managed provider.");
        const login = claude ? { claude, account: digest("claude", claude), base: claudeAccountBase } : codex ? { codex, account: digest("codex", codex), base: codexAccountBase } : sources.get(credential.authRef);
        if (codex && (provider.type !== "openai_responses" || provider.capabilities?.some(c => c.type !== "openai_responses")))
          throw Error("Codex OAuth requires the Responses protocol");
        if (!login || login.base !== base(provider) || credential.api_key || credential.apiKey || credential.apikey ||
            provider.capabilities?.some(c => c.baseUrl && c.baseUrl.replace(/\/+$/, "") !== login.base))
          throw Error(claude ? "Claude OAuth requires a managed local endpoint and no API key" :
            codex ? "Codex OAuth requires a matching endpoint and no API key" :
            "authRef requires an enabled Kimi OAuth provider with a matching endpoint and no API key");
        this.entries.set(slot(provider, providerCredentialRuntimeId(provider, credential)), login);
      }
    }
  }

  get(provider: GatewayProviderConfig, id: string) { return this.entries.get(slot(provider, id)); }

  async prepare(login: Login, url: string, headers: Record<string, string>, body?: unknown) {
    if ("claude" in login) throw Error("Claude OAuth cannot be forwarded over HTTP");
    const destination = new URL(url);
    if ("codex" in login && destination.protocol === "wss:") destination.protocol = "https:";
    if (!destination.href.startsWith(login.base + "/") || destination.origin !== new URL(login.base).origin ||
        destination.username || destination.password || destination.hash)
      throw Error("OAuth endpoint mismatch");
    if ("codex" in login) {
      const auth = await resolveCodex(login.codex);
      for (const key of Object.keys(headers)) {
        if (/^(authorization|x-api-key|x-goog-api-key|chatgpt-account-id|x-openai-fedramp|openai-organization|openai-project|cookie)$/i.test(key))
          delete headers[key];
      }
      headers.authorization = "Bearer " + auth.token;
      headers["chatgpt-account-id"] = auth.workspace;
      if (auth.fedramp) headers["x-openai-fedramp"] = "true";
      if (isRecord(body) && destination.pathname.endsWith("/responses")) {
        delete body.max_output_tokens;
        body.store = false;
        body.instructions ||= "You are a helpful assistant.";
        body.stream = true;
        if (typeof body.input === "string") body.input = [{ role: "user", content: body.input }];
      }
      return async () => (await resolveCodex(login.codex, auth.token)).token !== auth.token;
    }
    const auth = await resolveKimiAuth(login.ref);
    if (!auth?.accessToken || kimiAccessTokenExpired(auth)) throw Error("OAuth login unavailable");
    const actual = readKimiAuth(login.ref);
    if (actual?.accessToken !== auth.accessToken) throw Error("OAuth login changed");
    for (const key of Object.keys(headers)) if (/^(authorization|x-api-key|x-goog-api-key)$/i.test(key)) delete headers[key];
    Object.assign(headers, kimiIdentityHeaders(), { authorization: "Bearer " + auth.accessToken });
    return async () => {
      const next = await resolveKimiAuth(login.ref, auth.accessToken);
      return !!next?.accessToken && next.accessToken !== auth.accessToken && !kimiAccessTokenExpired(next);
    };
  }
}
