import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const projectRoot = path.resolve(__dirname, "..");
const archive = path.join(projectRoot, "native/restai-source.tar");

export function prepareLocalGatewayPackage() {
  const restaiRoot = path.resolve(process.env.CCR_RESTAI_DIR || path.join(projectRoot, "../../restai"));
  if (existsSync(archive)) unlinkSync(archive);
  if (existsSync(path.join(restaiRoot, "src/embed/Cargo.toml"))) {
    const commit = process.env.CCR_RESTAI_DIR ? "HEAD" : readFileSync(path.join(projectRoot, "native/RESTAI_REV"), "utf8").trim();
    run("git", ["archive", "--format=tar", "-o", archive, commit, "src/embed", "src/gateway_runtime",
      "src/kernel", "vendor", "LICENSE"], { cwd: restaiRoot });
  }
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

if (import.meta.url === `file://${process.argv[1]}`) {
  const command = process.argv[2] ?? "prepare";
  if (command === "prepare") {
    prepareLocalGatewayPackage();
  } else if (command === "clean") {
    cleanLocalGatewayPackage();
  } else {
    throw new Error(`Unknown docker local gateway command: ${command}`);
  }
}
