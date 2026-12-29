import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const manifest = dir => JSON.parse(readFileSync(dir + "package.json", "utf8"));
const { version } = manifest("");
const cli = manifest("packages/cli/");
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
assert.equal(cli.name, "@musistudio/miwu");
assert.deepEqual(cli.bin, { miwu: "dist/main/cli.js" });
for (const pkg of ["cli", "core", "electron", "ui"]) {
  assert.equal(manifest("packages/" + pkg + "/").version, version, "Version mismatch in " + pkg);
}
if (process.env.PUBLISH === "true" || process.env.GITHUB_REF_TYPE === "tag") {
  assert.equal(process.env.GITHUB_REF, "refs/tags/v" + version, "Select the matching release tag");
}
console.log(version);
