import type {
  GatewayProviderConfig, ProviderAccountConfig, ProviderAccountConnectorConfig, ProviderAccountHttpJsonConnectorConfig,
  ProviderAccountSnapshot, ProviderAccountTestResult, ProviderCredentialConfig
} from "@miwu/core/contracts/app";
import { effectiveProviderAccountConfig, providerAccountConnectorsAreDefaultStandard } from "@miwu/core/providers/account-service";
import { findProviderPresetByBaseUrl } from "@miwu/core/providers/presets";
import { providerCredentialApiKey, providerCredentialRuntimeId } from "@miwu/core/providers/runtime-topology";
import { checkRevision, confirmed, edits, lookup, parse, persist, type Options } from "./edits";
import { mergePatch, readObject, validateInput } from "./inputs";
import { invoke, loadSettings, owner } from "./management-client";
import { panelState, showAccount } from "./panel-command";

const custom = ["--endpoint", "--id", "--remaining", "--limit", "--used", "--label", "--unit", "--auth", "--method"];
const inputs = ["--data", ...custom];

function baseUrl(p: GatewayProviderConfig) {
  return p.api_base_url || p.baseUrl || p.baseurl || "";
}

function credentialById(p: GatewayProviderConfig, id?: string) {
  if (!id) return;
  const found = p.credentials?.filter(c => providerCredentialRuntimeId(p, c) === id);
  if (found?.length !== 1) throw new Error("Unknown or ambiguous credential. Use balance list.");
  return found[0];
}

function describe(p: GatewayProviderConfig, credential?: ProviderCredentialConfig) {
  const account = credential?.account ?? p.account;
  const preset = findProviderPresetByBaseUrl(baseUrl(p));
  const effective = effectiveProviderAccountConfig(p, account);
  return {
    provider: p.name, providerEnabled: p.enabled !== false,
    selector: credential ? p.name + "::" + providerCredentialRuntimeId(p, credential) : p.name,
    inherited: !!credential && credential.account === undefined,
    preset: preset?.account?.enabled ? preset.id : undefined,
    account: account ?? null, effective: effective ?? null
  };
}

function summary(p: GatewayProviderConfig) {
  const { provider, providerEnabled, account, preset, effective } = describe(p);
  return {
    provider, providerEnabled, preset, enabled: !!account?.enabled,
    connectors: effective?.connectors?.map(({ type, id }) => ({ type, id })) ?? [],
    credentials: p.credentials?.map(c => ({
      id: providerCredentialRuntimeId(p, c), label: c.name || c.label, enabled: c.enabled !== false,
      selector: provider + "::" + providerCredentialRuntimeId(p, c), inherited: !c.account,
      balanceEnabled: !!(c.account ?? account)?.enabled
    })) ?? []
  };
}

function connectorIndex(connectors: ProviderAccountConnectorConfig[], ref: string) {
  if (/^#\d+$/.test(ref)) {
    const index = Number(ref.slice(1));
    if (connectors[index]) return index;
  }
  const matches = connectors.filter(c => c.id === ref);
  if (matches.length !== 1) throw new Error("Unknown or ambiguous connector. Use balance get and an ID or '#0' for the first connector.");
  return connectors.indexOf(matches[0]);
}

function verifyEndpoint(endpoint: string, p: GatewayProviderConfig, sendsKey: boolean, explicitAuth: boolean) {
  if (!URL.canParse(endpoint)) throw new Error("Expected an absolute HTTP(S) balance endpoint.");
  const url = new URL(endpoint);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error("Use an HTTP(S) endpoint without embedded credentials or a fragment.");
  }
  if (sendsKey && !explicitAuth && (!URL.canParse(baseUrl(p)) || url.origin !== new URL(baseUrl(p)).origin)) {
    throw new Error("Cross-origin balance endpoint. Use --auth none or explicitly set auth to provider-api-key or provider-api-key-raw after verifying the destination.");
  }
}

function validateAmount(value: unknown): void {
  if (typeof value === "number" || value === undefined) return;
  if (Array.isArray(value) && value.length) return value.forEach(validateAmount);
  if (typeof value !== "string" || value.split(/\s+-\s+/).some(term =>
    !term.trim() || (!/^\$(?:\.|\[|$)/.test(term.trim()) && !Number.isFinite(Number(term))))) {
    throw new Error("Use a numeric value or a JSON path starting with $, for example $.data.remaining.");
  }
}

function validateConnector(connector: ProviderAccountConnectorConfig, provider: GatewayProviderConfig, test: boolean) {
  validateInput(connector, "ProviderAccountConnectorConfig");
  if (connector.id !== undefined && !connector.id.trim()) throw new Error("Use a nonempty connector ID.");
  if (connector.type === "local-estimate") {
    if (!connector.windows.length || connector.windows.some(w => !w.id.trim() || !w.label.trim() || w.limit <= 0)) {
      throw new Error("Local estimates require named windows with positive limits.");
    }
    return;
  }
  if (connector.type === "plugin") {
    if (!connector.pluginId.trim() || !connector.connectorId.trim()) throw new Error("Specify pluginId and connectorId.");
    return;
  }
  if (connector.type === "standard") {
    for (const url of [connector.endpoint, ...(connector.endpoints ?? [])]) {
      if (url !== undefined) verifyEndpoint(url, provider, connector.auth !== "none", !!connector.auth);
    }
    return;
  }
  const browser = connector.type === "webcontent-json";
  verifyEndpoint(connector.endpoint, provider, !browser && connector.auth !== "none", browser || !!connector.auth);
  const meters = connector.mapping.meters;
  if (new Set(meters.map(m => m.id)).size !== meters.length) throw new Error("Meter IDs must be unique.");
  if (!connector.parser && !test && !meters.length) throw new Error("Specify --remaining, --limit or --used, or supply a mapping with --data.");
  for (const meter of meters) {
    [meter.remaining, meter.limit, meter.used].forEach(validateAmount);
    if (!meter.id.trim() || !meter.label.trim() || !meter.unit?.trim() ||
        [meter.remaining, meter.limit, meter.used].every(value => value === undefined || value === "")) {
      throw new Error("Each mapped meter needs id, label, unit and a remaining, limit or used expression.");
    }
  }
}

function buildConnector(options: Options, previous?: ProviderAccountConnectorConfig): ProviderAccountConnectorConfig {
  if (options.has("--data")) {
    if (custom.some(flag => options.has(flag))) throw new Error("Use --data alone for connector JSON.");
    const patch = readObject(options.get("--data")!);
    if (previous && ("endpoint" in patch || "endpoints" in patch) && !("auth" in patch) &&
        "auth" in previous && previous.auth && previous.auth !== "none") {
      throw new Error("Specify auth again when changing an authenticated connector endpoint.");
    }
    const value = previous && (!patch.type || previous.type === patch.type) ? structuredClone(previous) : {};
    mergePatch(value, patch);
    validateInput(value, "ProviderAccountConnectorConfig");
    return value as ProviderAccountConnectorConfig;
  }
  if (!custom.some(flag => options.has(flag)) && previous) return previous;
  if (previous && (previous.type !== "http-json" || previous.parser || previous.mapping.meters.length !== 1)) {
    throw new Error("Use --data for this connector.");
  }
  const id = options.get("--id") ?? previous?.id ?? "balance";
  const item: ProviderAccountHttpJsonConnectorConfig = previous ? structuredClone(previous) :
    { type: "http-json", endpoint: "", mapping: { meters: [] } };
  item.id = id;
  if (options.has("--endpoint") && item.endpoint !== options.get("--endpoint") && !options.has("--auth") &&
      item.auth && item.auth !== "none") {
    throw new Error("Specify --auth again when changing an authenticated connector endpoint.");
  }
  item.endpoint = options.get("--endpoint") ?? item.endpoint;
  if (!item.endpoint) throw new Error("Supply --endpoint or --data. See help balance.");
  if (options.has("--auth")) item.auth = options.get("--auth") as typeof item.auth;
  if (options.has("--method")) item.method = options.get("--method") as typeof item.method;
  const meter = item.mapping.meters[0] ?? { id, kind: "balance", label: "Balance", unit: "USD" };
  for (const field of ["remaining", "limit", "used", "unit", "label"] as const) {
    if (options.has("--" + field)) meter[field] = options.get("--" + field)!;
  }
  if ([meter.remaining, meter.used, meter.limit].some(value => value !== undefined)) item.mapping.meters = [meter];
  return item;
}

async function testConnector(provider: GatewayProviderConfig, credential: ProviderCredentialConfig | undefined,
  connector: ProviderAccountConnectorConfig) {
  if (connector.type !== "http-json" && connector.type !== "webcontent-json") throw new Error("Test supports HTTP and browser JSON. Use balance refresh for other installed connectors.");
  if (connector.type === "webcontent-json" && owner() !== "desktop") throw new Error("Open miwu Desktop for browser account queries.");
  const needsKey = connector.type === "http-json" && connector.auth !== "none";
  const active = provider.credentials?.filter(c => c.enabled !== false && providerCredentialApiKey(c)) ?? [];
  if (needsKey && !credential && active.length > 1) throw new Error("Choose --credential from balance list to test with one key.");
  const selected = credential ?? active[0];
  const apiKey = selected ? providerCredentialApiKey(selected) : provider.api_key || provider.apiKey || provider.apikey;
  const result = await invoke("testProviderAccountConnector", [{
    connector, baseUrl: baseUrl(provider), providerName: provider.name, ...(needsKey && apiKey ? { apiKey } : {})
  }]).catch(error => {
    // Provider error bodies sometimes echo the request, including its credentials.
    const message = error instanceof Error ? error.message : String(error);
    const status = message.match(/Account endpoint returned HTTP \d{3}/)?.[0];
    if (status) throw new Error(status + ". Check the endpoint and authentication.");
    throw new Error(apiKey ? message.replaceAll(apiKey, "[REDACTED]") : message);
  }) as ProviderAccountTestResult;
  // Arbitrary upstream payloads and path previews can contain credentials.
  return { provider: provider.name, meters: result.meters, status: result.status, paths: result.paths.map(({ path, type }) => ({ path, type })) };
}

export async function balanceCommand(action: string, args: string[]) {
  if (action === "list") {
    parse(args, 0);
    const config = await loadSettings();
    return { configRevision: config.configRevision, providers: config.Providers.map(summary) };
  }
  if (action === "query" || action === "refresh") {
    const { values: [ref] } = parse(args, 0, 1);
    const name = ref ? lookup((await loadSettings()).Providers, ref, "provider").name : undefined;
    const results = await invoke("getProviderAccountSnapshots", [name, { forceRefresh: action === "refresh" }]) as ProviderAccountSnapshot[];
    return results.map(snapshot => ({ ...snapshot, selector: snapshot.credentialId ? snapshot.provider + "::" + snapshot.credentialId : snapshot.provider }));
  }
  const writing = ["add", "update", "enable", "disable", "inherit", "remove"].includes(action);
  if (!writing && action !== "get" && action !== "test") throw new Error("Unknown action. See help balance.");
  const count = ["update", "remove"].includes(action) ? 2 : 1;
  const flags = ["--credential", ...(writing ? [...edits, "--confirm"] : action === "test" ? ["--confirm"] : []),
    ...(["add", "test", "update"].includes(action) ? inputs : []),
    ...(["add", "update", "enable"].includes(action) ? ["--interval-ms", "--show"] : [])];
  const { options, values: [ref, connectorRef] } = parse(args, count, action === "test" ? 2 : count, flags);
  if (action === "test" && !options.has("--confirm")) throw new Error("Testing contacts the endpoint. Review the destination and pass --confirm.");
  if (writing) confirmed(options);
  const config = await loadSettings();
  checkRevision(config, options);
  const provider = lookup(config.Providers, ref, "provider");
  const credential = credentialById(provider, options.get("--credential"));
  if (action === "get") return { configRevision: config.configRevision, ...describe(provider, credential) };
  const target = credential ?? provider;
  const account: ProviderAccountConfig = structuredClone(target.account ?? provider.account ?? {});
  const connectors = account.connectors ??= [];
  const index = connectorRef ? connectorIndex(connectors, connectorRef) : -1;
  if (action === "test" || action === "add" || action === "update") {
    if (action === "update" && !inputs.some(flag => options.has(flag)) && !options.has("--interval-ms")) throw new Error("Supply connector edits or --interval-ms.");
    const connector = buildConnector(options, connectors[index]);
    validateConnector(connector, provider, action === "test");
    if (action === "test") return testConnector(provider, credential, connector);
    if (action === "add" && providerAccountConnectorsAreDefaultStandard(connectors)) {
      // The implicit preset only resolves when it is the sole connector.
      const preset = effectiveProviderAccountConfig(provider, { ...account, enabled: true });
      connectors.splice(0, 1, ...structuredClone(preset?.connectors ?? []));
    }
    if (connector.id && connectors.some((other, i) => i !== index && other.id === connector.id)) {
      throw new Error("Connector ID already exists. Use balance update or another --id.");
    }
    if (index >= 0) connectors[index] = connector;
    else connectors.push(connector);
    if (action === "add") account.enabled = true;
  } else if (action === "remove") {
    connectors.splice(index, 1);
    if (!connectors.length) account.enabled = false;
  } else if (action === "inherit") {
    if (!credential) throw new Error("Specify --credential to clear an override.");
    delete credential.account;
  } else {
    account.enabled = action === "enable";
    if (account.enabled && !connectors.length) connectors.push({ type: "standard" });
  }
  if (options.has("--interval-ms")) {
    const n = Number(options.get("--interval-ms"));
    if (!Number.isSafeInteger(n) || n < 30000) throw new Error("Use --interval-ms of at least 30000.");
    account.refreshIntervalMs = n;
  }
  if (action !== "inherit") {
    if (account.enabled && !effectiveProviderAccountConfig(provider, account)) throw new Error("No built-in balance preset for this provider. Use balance add with a custom connector.");
    validateInput(account, "ProviderAccountConfig");
    target.account = account;
  }
  const show = options.get("--show");
  if (show) {
    if (!["overview", "tray", "both"].includes(show)) throw new Error("Use --show overview, tray or both.");
    const key = describe(provider, credential).selector;
    if (show !== "tray") showAccount(config, "overview", key);
    if (show !== "overview") showAccount(config, "tray", key);
  }
  return persist(config, options, saved => {
    const p = lookup(saved.Providers, provider.name, "provider");
    return { ...describe(p, credentialById(p, options.get("--credential"))),
      ...(show && show !== "tray" ? { overview: panelState(saved, "overview") } : {}),
      ...(show && show !== "overview" ? { tray: panelState(saved, "tray") } : {}) };
  });
}
