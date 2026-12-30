import { spawnSync } from "node:child_process";
import { existsSync, unlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { restaiRef, restaiVersion, restaiSourceDirectory } from "./restai.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const projectRoot = path.resolve(__dirname, "..");
const archive = path.join(projectRoot, "native/restai-source.tar");

export function prepareLocalGatewayPackage() {
  if (existsSync(archive)) unlinkSync(archive);
  run("git", ["archive", "--format=tar", "-o", archive, `--prefix=restai-${restaiVersion}/`, restaiRef, "src/embed", "src/gateway_runtime",
    "src/kernel", "vendor", "LICENSE"], { cwd: restaiSourceDirectory() });
}

export function cleanLocalGatewayPackage() {
  if (existsSync(archive)) unlinkSync(archive);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? projectRoot,
    encoding: "utf8",
    stdio: options.capture ? "pipe" : "inherit"
  });
  if (result.status !== 0) {
    throw new Error([
      `${command} ${args.join(" ")} failed with code ${result.status ?? "unknown"}`,
      result.stdout,
      result.stderr
    ].filter(Boolean).join("\n"));
  }
  return result.stdout?.trim() ?? "";
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const command = process.argv[2] ?? "prepare";
  if (command === "prepare") {
    prepareLocalGatewayPackage();
  } else if (command === "clean") {
    cleanLocalGatewayPackage();
  } else {
    throw new Error(`Unknown docker local gateway command: ${command}`);
  }
}
