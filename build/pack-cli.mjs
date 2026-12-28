import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, renameSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyRestaiHost } from "./verify-packaged-app.cjs";

const targets = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-x64"];

// Validate the whole matrix before rebuilding or replacing any local assets.
export function cliPackageHosts(source) {
  return targets.map(target => {
    const [platform, arch] = target.split("-");
    const name = platform === "win32" ? "miwu-restai.exe" : "miwu-restai";
    const file = path.join(source, target, name);
    verifyRestaiHost(file, platform, arch);
    return { target, name, file };
  });
}

export function installCliHosts(hosts, mainDir) {
  for (const { target, name, file } of hosts) {
    const dir = path.join(mainDir, "native", target);
    mkdirSync(dir, { recursive: true });
    const destination = path.join(dir, name);
    if (target === `${process.platform}-${process.arch}`) {
      // Move the local copy emitted by build:assets out of the flat layout.
      renameSync(path.join(mainDir, name), destination);
    } else {
      copyFileSync(file, destination);
    }
    // GitHub artifact downloads lose Unix executable bits.
    chmodSync(destination, 0o755);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const hosts = cliPackageHosts(path.join(root, ".tmp/cli-native"));
  const local = hosts.find(host => host.target === `${process.platform}-${process.arch}`);
  if (!local) throw new Error("Run CLI packaging on a supported target.");
  execFileSync(process.execPath, ["build/build.mjs", "--use-local-catalogs"], {
    cwd: root, stdio: "inherit", env: { ...process.env, MIWU_RESTAI_BIN: local.file }
  });
  installCliHosts(hosts, path.join(root, "packages/cli/dist/main"));
}
