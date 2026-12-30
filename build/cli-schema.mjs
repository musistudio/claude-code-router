import { pluginSdk } from "./plugin-sdk.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Embed the input contracts in the CLI, including the copy shipped with Electron.
// The TypeScript compiler is a build dependency only.
export function cliSchemaPlugin() {
  return {
    name: "cli-schema",
    setup(build) {
      build.onResolve({ filter: /^\.\/plugin-sdk-data$/ }, () => ({ path: "plugin-sdk-data", namespace: "miwu-sdk" }));
      build.onLoad({ filter: /.*/, namespace: "miwu-sdk" }, pluginSdk);
      build.onResolve({ filter: /^\.\/input-schemas$/ }, () => ({ path: "input-schemas", namespace: "miwu" }));
      build.onLoad({ filter: /.*/, namespace: "miwu" }, async () => {
        const ts = (await import("typescript")).default;
        const root = fileURLToPath(new URL("../packages/core/src/contracts/", import.meta.url));
        const files = ["app", "cloud", "codex-remote", "management", "plugin-page"].map(file => path.join(root, file + ".ts"));
        files.push(path.resolve(root, "../../../cli/src/automation-types.ts"), path.resolve(root, "../theme/contracts.ts"));
        const program = ts.createProgram(files, { strict: true, types: [], target: ts.ScriptTarget.ESNext, lib: ["lib.es2022.d.ts"] });
        const checker = program.getTypeChecker();
        const types = new Map();
        for (const file of files) {
          for (const node of program.getSourceFile(file).statements) {
            if (ts.isTypeAliasDeclaration(node) && !node.typeParameters) {
              types.set(node.name.text, checker.getTypeAtLocation(node));
            }
          }
        }
        const definitions = {};
        const flags = ts.TypeFlags;
        function schema(type, inline = false) {
          const name = type.aliasSymbol?.name;
          if (!inline && name && types.get(name) === type) {
            define(name);
            return { $ref: "#/$defs/" + name };
          }
          if (type.flags & flags.Boolean) return { type: "boolean" };
          if (type.flags & flags.BooleanLiteral) return { const: type.intrinsicName === "true" };
          if (type.flags & flags.Null) return { type: "null" };
          if (type.isLiteral()) return { const: type.value };
          if (type.flags & flags.TemplateLiteral && type.texts[0] === "plugin:") {
            const id = "[a-zA-Z0-9_][a-zA-Z0-9._-]{0,79}";
            return { type: "string", pattern: "^plugin:" + id + "(/" + id + ")?$" };
          }
          if (type.flags & flags.StringLike) return { type: "string" };
          if (type.flags & flags.NumberLike) return { type: "number" };
          if (type.flags & (flags.Unknown | flags.Any)) return {};
          if (type.isUnion()) {
            const members = type.types.filter(t => !(t.flags & flags.Undefined));
            if (members.length === 1) return schema(members[0]);
            if (members.every(t => t.isLiteral())) return { enum: members.map(t => t.value) };
            if (name === "DesktopPage") return { anyOf: [
              { enum: members.filter(t => t.isLiteral()).map(t => t.value) },
              ...members.filter(t => !t.isLiteral()).map(t => schema(t))
            ] };
            return { anyOf: members.map(t => schema(t)) };
          }
          if (checker.isArrayType(type)) return { type: "array", items: schema(checker.getTypeArguments(type)[0]) };
          const properties = {};
          const required = [];
          for (const prop of type.getProperties()) {
            properties[prop.name] = schema(checker.getTypeOfSymbol(prop));
            if (!(prop.flags & ts.SymbolFlags.Optional)) required.push(prop.name);
          }
          const index = type.getStringIndexType();
          return { type: "object", properties, required, additionalProperties: index ? schema(index) : false };
        }
        function define(name) {
          if (Object.hasOwn(definitions, name)) return;
          definitions[name] = {};
          definitions[name] = schema(types.get(name), true);
        }
        for (const name of types.keys()) {
          if (/Request$|Filter$|Query$|Options$|^VirtualModelFusion.*Config$|^DesktopPage$|^ProviderDeepLinkPayload$/.test(name) ||
              ["Appearance", "PluginTestSuite", "AppConfig", "UsageStatsRange", "DiscoverySource", "ProviderImportSource", "ProviderImportSelection", "McpServerInput", "Language", "Theme", "ApiKeyConfig", "ProviderModelMetadata", "ProfileConfig", "GatewayProviderConfig"].includes(name)) define(name);
        }
        return { contents: JSON.stringify(definitions), loader: "json", watchFiles: files };
      });
    }
  };
}
