import sdk from "./plugin-sdk-data";
import type { GatewayPluginContext } from "@miwu/core/plugins/service";
import type { GatewayPluginPermission, GatewayPluginSurface } from "@miwu/core/contracts/app";
import { parse } from "./edits";
import { CliError } from "./cli-error";

const access: Partial<Record<keyof GatewayPluginContext, [GatewayPluginPermission, GatewayPluginSurface?]>> = {
  registerGatewayRoute: ["gateway-routes", "gateway"],
  registerGatewayRequestTransform: ["gateway-request-transforms", "gateway"],
  registerHttpBackend: ["http-backends", "gateway"],
  registerCoreGatewayPlugin: ["core-gateway-plugins", "gateway"],
  registerCoreGatewayProviderPlugin: ["core-provider-plugins", "provider"],
  registerCoreGatewayVirtualModelProfile: ["virtual-model-profiles", "gateway"],
  registerApp: ["apps", "apps"],
  registerPage: ["pages", "apps"],
  registerProviderAccountConnector: ["provider-account-connectors", "provider"],
  openSqliteStore: ["sqlite-store"],
  browser: ["browser"]
};

export function sdkTypes() {
  return ['import type { IncomingMessage, ServerResponse } from "node:http";',
    'import type { Buffer } from "node:buffer";', ...Object.values(sdk.declarations),
    'export type Plugin = LoadedPlugin | NonNullable<LoadedPlugin["setup"]>;'].join("\n\n") + "\n";
}

export function pluginSdk(args: string[]) {
  const { values: [name] } = parse(args, 0, 1);
  const members = Object.fromEntries(Object.entries(sdk.members).map(([key, signature]) => {
    const [permission, surface] = access[key as keyof GatewayPluginContext] ?? [];
    return [key, { signature, permission, surface }];
  }));
  if (!name) return {
    schemaVersion: 1, entry: "LoadedPlugin", application: "ApplicationHandler", members,
    lifecycle: ["setup(ctx) or activate(ctx)", "returned GatewayPluginRegistration", "stop({reason})"],
    notes: ["JavaScript modules require trusted-code. Browser operations also require Desktop and granted origins.",
      "Use plugin sdk <member-or-type> for definitions. Redirect plugin sdk --types to a .d.ts file (requires @types/node)."],
    types: Object.keys(sdk.declarations).sort()
  };
  const member = Object.hasOwn(members, name) ? members[name] : undefined;
  const signature = member?.signature ?? (Object.hasOwn(sdk.declarations, name) ? sdk.declarations[name] : undefined);
  if (!signature) throw new CliError("RESOURCE_NOT_FOUND", "Unknown SDK symbol. Run plugin sdk for the index.");
  const definitions: Record<string, string> = {};
  for (const key of signature.match(/\b\w+\b/g) ?? []) {
    if (key !== name && Object.hasOwn(sdk.declarations, key)) definitions[key] = sdk.declarations[key];
  }
  return { name, ...member, signature, definitions };
}
