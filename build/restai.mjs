import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const native = path.join(root, "native");
const name = process.platform === "win32" ? "miwu-restai.exe" : "miwu-restai";
export const restaiVersion = readFileSync(path.join(native, "RESTAI_VERSION"), "utf8").trim();
if (!/^v[0-9]+[.][0-9]+[.][0-9]+$/.test(restaiVersion)) throw new Error("Expected a vX.Y.Z tag in native/RESTAI_VERSION.");

export const restaiRef = "refs/tags/" + restaiVersion;

function hasRestaiVersion(directory) {
  return existsSync(path.join(directory, ".git")) &&
    spawnSync("git", ["cat-file", "-e", restaiRef + "^{commit}"], { cwd: directory, stdio: "ignore" }).status === 0;
}

export function restaiSourceDirectory() {
  if (process.env.MIWU_RESTAI_DIR) return path.resolve(process.env.MIWU_RESTAI_DIR);
  const local = path.resolve(root, "../../restai");
  if (hasRestaiVersion(local)) return local;
  const checkout = path.join(root, ".tmp", "restai-" + restaiVersion);
  if (!hasRestaiVersion(checkout)) {
    mkdirSync(checkout, { recursive: true });
    const git = (...args) => execFileSync("git", args, { cwd: checkout, stdio: "inherit" });
    git("init");
    // Keep using SSH when the developer already uses it for the sibling repo.
    const remote = spawnSync("git", ["remote", "get-url", "origin"], { cwd: local, encoding: "utf8" });
    const ssh = "git@github.com:The-NeXT-AI/restai.git";
    git("fetch", "--depth=1", remote.stdout?.trim() === ssh ? ssh : "https://github.com/The-NeXT-AI/restai.git", "tag", restaiVersion);
  }
  return checkout;
}

export function buildRestai() {
  if (process.env.MIWU_RESTAI_BIN) return path.resolve(process.env.MIWU_RESTAI_BIN);
  let source = restaiSourceDirectory();
  // Default builds must be reproducible while RestAI is being edited in a
  // sibling checkout. Use MIWU_RESTAI_DIR to opt into a working tree.
  const workingTree = Boolean(process.env.MIWU_RESTAI_DIR);
  const directories = ["src/embed", "src/gateway_runtime", "src/kernel", "vendor"];
  const prepared = path.join(root, ".tmp", workingTree ? "restai-src-local" : "restai-src-" + restaiVersion);
  const ready = path.join(prepared, ".ready");
  if (workingTree || !existsSync(ready)) {
    mkdirSync(prepared, { recursive: true });
    if (workingTree) {
      for (const dir of directories) cpSync(path.join(source, dir), path.join(prepared, dir), { recursive: true, preserveTimestamps: true });
    } else {
      const archive = execFileSync("git", ["archive", restaiRef, ...directories],
        { cwd: source, maxBuffer: 64 * 1024 * 1024 });
      execFileSync("tar", ["xf", "-"], { cwd: prepared, input: archive });
    }
    writeFileSync(ready, restaiVersion);
  }
  source = prepared;
  // Use a private manifest for path dependencies. Only an explicitly
  // selected working tree may reconcile its copy of Cargo.lock.
  const stage = path.join(root, workingTree ? ".tmp/miwu-restai-local" : ".tmp/miwu-restai");
  mkdirSync(path.join(stage, "src"), { recursive: true });
  const files = readdirSync(path.join(native, "src"), { recursive: true })
    .filter(file => /\.(?:rs|sql|json)$/.test(file)).map(file => path.join("src", file));
  for (const file of [...files, "Cargo.lock"]) {
    const target = path.join(stage, file);
    mkdirSync(path.dirname(target), { recursive: true });
    const original = path.join(native, file);
    if (!existsSync(target) || !readFileSync(target).equals(readFileSync(original))) copyFileSync(original, target);
  }
  const cargo = readFileSync(path.join(native, "Cargo.toml"), "utf8");
  const manifest = path.join(stage, "Cargo.toml");
  const content = cargo.replace('"../../../restai/src/embed"', () => JSON.stringify(path.join(source, "src/embed")))
    .replace('"../../../restai/vendor/rquickjs-core"', () => JSON.stringify(path.join(source, "vendor/rquickjs-core")));
  if (!existsSync(manifest) || readFileSync(manifest, "utf8") !== content) writeFileSync(manifest, content);
  const target = workingTree ? path.join(stage, "target") : path.join(native, "target");
  execFileSync("cargo", ["build", "--manifest-path", manifest, "--target-dir", target, "--release",
    ...(workingTree ? [] : ["--locked"])],
    { cwd: root, stdio: "inherit" });
  return path.join(target, "release", name);
}

export function installRestai(packages = ["core", "cli", "electron"]) {
  const binary = buildRestai();
  for (const pkg of packages) {
    const dir = path.join(root, "packages", pkg, "dist/main");
    mkdirSync(dir, { recursive: true });
    const output = path.join(dir, name);
    if (binary !== output) copyFileSync(binary, output);
    chmodSync(output, 0o755);
    copyFileSync(path.join(native, "RESTAI-LICENSE"), path.join(dir, "RESTAI-LICENSE"));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) installRestai();
