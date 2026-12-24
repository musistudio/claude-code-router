import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const native = path.join(root, "native");
const name = process.platform === "win32" ? "ccr-restai.exe" : "ccr-restai";
const revision = readFileSync(path.join(native, "RESTAI_REV"), "utf8").trim();

function sourceDirectory() {
  if (process.env.CCR_RESTAI_DIR) return path.resolve(process.env.CCR_RESTAI_DIR);
  const local = path.resolve(root, "../../restai");
  if (existsSync(path.join(local, "src/embed/Cargo.toml"))) return local;
  const checkout = path.join(root, ".tmp", "restai-" + revision);
  if (!existsSync(path.join(checkout, "src/embed/Cargo.toml"))) {
    mkdirSync(checkout, { recursive: true });
    const git = (...args) => execFileSync("git", args, { cwd: checkout, stdio: "inherit" });
    git("init");
    git("fetch", "--depth=1", "https://github.com/musistudio/restai.git", revision);
    git("checkout", "--detach", revision);
  }
  return checkout;
}

export function buildRestai() {
  if (process.env.CCR_RESTAI_BIN) return path.resolve(process.env.CCR_RESTAI_BIN);
  let source = sourceDirectory();
  // Default builds must be reproducible while RestAI is being edited in a
  // sibling checkout. Use CCR_RESTAI_DIR to opt into a working tree.
  const patches = [
    ["src/gateway_runtime/src/config/mod.rs", "pub struct UpstreamProxy", "restai-proxy.patch"],
    ["src/gateway_runtime/src/extensions/plugin.rs", "pub struct PreparedInference", "restai-extensions.patch"],
    ["src/gateway_runtime/src/extensions/plugin.rs", "fn websocket_headers(", "restai-websocket.patch"],
    ["src/kernel/src/protocol/anthropic/request.rs", "adjacent reasoning.text fragments", "restai-reasoning.patch"],
    ["src/kernel/src/protocol/mod.rs", "pub mod compatibility;", "restai-compatibility.patch"]
  ];
  const pending = (dir) => patches.filter(([file, marker]) => !readFileSync(path.join(dir, file), "utf8").includes(marker));
  const workingTree = Boolean(process.env.CCR_RESTAI_DIR) && !pending(source).length;
  if (!workingTree) {
    const commit = process.env.CCR_RESTAI_DIR
      ? execFileSync("git", ["rev-parse", "HEAD"], { cwd: source, encoding: "utf8" }).trim() : revision;
    const hash = createHash("sha256").update(commit);
    for (const [, , patch] of patches) hash.update(readFileSync(path.join(native, patch)));
    const stage = path.join(root, ".tmp", "restai-" + hash.digest("hex").slice(0, 20));
    const ready = path.join(stage, ".ready");
    if (!existsSync(ready)) {
      mkdirSync(stage, { recursive: true });
      const archive = execFileSync("git", ["archive", commit, "src/embed", "src/gateway_runtime", "src/kernel", "vendor"],
        { cwd: source, maxBuffer: 64 * 1024 * 1024 });
      execFileSync("tar", ["xf", "-"], { cwd: stage, input: archive });
      for (const [, , patch] of pending(stage)) {
        execFileSync("git", ["apply", "--no-index", "--directory=" + path.relative(root, stage).replaceAll("\\", "/"),
          path.join(native, patch)], { cwd: root });
      }
      writeFileSync(ready, commit);
    }
    source = stage;
  }
  // Use a private manifest for path dependencies. Only an explicitly
  // selected working tree may reconcile its copy of Cargo.lock.
  const stage = path.join(root, workingTree ? ".tmp/ccr-restai-local" : ".tmp/ccr-restai");
  mkdirSync(path.join(stage, "src"), { recursive: true });
  const files = readdirSync(path.join(native, "src"), { recursive: true })
    .filter(file => /\.(?:rs|sql)$/.test(file)).map(file => path.join("src", file));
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
