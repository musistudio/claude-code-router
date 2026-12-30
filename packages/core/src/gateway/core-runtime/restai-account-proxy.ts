import { account } from "@miwu/core/accounts/account-home";
import { accountProxy, assignedNode, hasProxyPool, verifyAccountExit } from "@miwu/core/accounts/proxy";
import { GatewayHookError } from "./restai-lifecycle";
import { fetchWithAccountProxy } from "@miwu/core/proxy/system-proxy-fetch";
import type { Lease } from "@miwu/core/plugins/built-ins/account-scheduler";

// Only the private, authenticated hop to the native host may receive a URL
// containing proxy credentials. A missing pinned exit must never go direct.
export async function applyAccountProxy(lease: Lease | undefined, target: URL, fields: Headers | Record<string, string>) {
  if (!lease) return;
  let url: string;
  try {
    const route = lease.codexId && hasProxyPool("codex") ? accountProxy("codex", account(lease.codexId).subject) : undefined;
    const node = route?.assignment.nodeId ?? lease.proxyNode;
    if (!node) return;
    url = route?.url ?? assignedNode(node);
    await verifyAccountExit(node, url, fetchWithAccountProxy);
  } catch { throw new GatewayHookError("Assigned proxy unavailable", 503); }
  target.pathname = "/miwu-account" + target.pathname;
  const key = "x-miwu-proxy-credential";
  if (fields instanceof Headers) fields.set(key, url);
  else fields[key] = url;
}
