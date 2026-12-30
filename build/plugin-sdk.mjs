import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

// Bundle the transitive public types, not the host implementation or a runtime
// dependency on TypeScript. No workspace aliases should escape into the SDK.
export async function pluginSdk() {
  const ts = (await import("typescript")).default;
  const root = fileURLToPath(new URL("../packages/core/src/", import.meta.url));
  const files = ["plugins/service", "plugins/application", "plugins/backend-service", "contracts/plugin-browser",
    "contracts/app", "contracts/tray-text", "providers/account-webcontent", "contracts/plugin-page"].map(file => path.join(root, file + ".ts"));
  const types = new Map();
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    for (const node of source.statements) {
      if (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) types.set(node.name.text, node);
    }
  }
  const declarations = {};
  // Resolve aliases based on runtime const tuples to literal unions.
  const program = ts.createProgram(files.slice(4, 6), { strict: true, types: [], target: ts.ScriptTarget.ESNext, lib: ["lib.es2022.d.ts"] });
  const checker = program.getTypeChecker();
  function include(name) {
    const node = types.get(name);
    if (!node || Object.hasOwn(declarations, name)) return;
    let text = node.getText();
    if (text.includes("typeof ")) {
      const source = program.getSourceFile(node.getSourceFile().fileName);
      const alias = source.statements.find(n => ts.isTypeAliasDeclaration(n) && n.name.text === name);
      function expand(query) {
        if (ts.isTypeQueryNode(query)) {
          const type = checker.typeToString(checker.getTypeAtLocation(query), alias, ts.TypeFormatFlags.NoTruncation);
          if (type.includes("typeof ") || type === "any") throw Error("Unresolved SDK type " + name);
          text = text.replace(query.getText(source), "(" + type + ")");
        }
        ts.forEachChild(query, expand);
      }
      expand(alias);
    }
    declarations[name] = text.startsWith("export ") ? text : "export " + text;
    function visit(child) {
      if (ts.isTypeReferenceNode(child)) include(child.typeName.getText());
      ts.forEachChild(child, visit);
    }
    visit(node);
  }
  for (const name of ["LoadedPlugin", "ApplicationHandler", "GatewayPluginRequestTransformOutput"]) include(name);
  const context = types.get("GatewayPluginContext");
  const members = Object.fromEntries(context.type.members.map(member => [member.name.text, member.type.getText()]));
  return { contents: JSON.stringify({ declarations, members }), loader: "json", watchFiles: files };
}
