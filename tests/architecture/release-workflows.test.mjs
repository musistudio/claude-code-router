import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { load } from "js-yaml";

const read = file => readFileSync(file, "utf8");
const { version } = JSON.parse(read("package.json"));

test("release validation allows branch previews but requires an exact version tag for publishing", () => {
  for (const [ref, publish, valid] of [
    ["refs/heads/main", false, true],
    ["refs/heads/main", true, false],
    ["refs/heads/v" + version, true, false],
    ["refs/tags/v" + version, true, true],
    ["refs/tags/v" + version + "-rc.1", true, false],
    ["refs/tags/v0.0.0", false, false]
  ]) {
    const result = spawnSync(process.execPath, ["build/release-version.mjs"], {
      encoding: "utf8",
      env: { ...process.env, GITHUB_REF: ref, GITHUB_REF_TYPE: ref.split("/")[1].slice(0, -1), PUBLISH: String(publish) }
    });
    if (valid) {
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), version);
    } else {
      assert.match(result.stderr, /Select the matching release tag/);
    }
  }
});

for (const [file, environment, prerequisite] of [
  ["cli-package", "npm", "package"],
  ["docker-release", "docker", "build"]
]) {
  test(file + " isolates publication behind a manual opt-in and successful checks", () => {
    const workflow = load(read(".github/workflows/" + file + ".yml"));
    const input = workflow.on.workflow_dispatch.inputs.publish;
    assert.equal(input.type, "boolean");
    assert.equal(input.default, false);
    const { publish, ...checks } = workflow.jobs;
    assert.equal(publish.environment, environment);
    assert.ok([publish.needs].flat().includes(prerequisite));
    assert.equal(publish.if, "github.event_name == 'workflow_dispatch' && inputs.publish && github.ref_type == 'tag'");
    for (const job of Object.values(checks)) {
      assert.notEqual(job.permissions?.["id-token"], "write");
      for (const step of job.steps) {
        assert.notEqual(step.with?.push, true);
        assert.doesNotMatch(step.uses ?? "", /docker\/login-action/);
        if (step.run?.includes("npm publish")) assert.match(step.run, /npm publish .*--dry-run/);
      }
    }
  });
}

test("release Compose pulls the versioned image and uses a stable data volume", () => {
  const { services: { miwu }, volumes } = load(read("docker-compose.release.yml"));
  assert.equal(miwu.image, "musistudio/miwu:${MIWU_VERSION:-" + version + "}");
  assert.equal(miwu.build, undefined);
  assert.deepEqual(miwu.ports, ["127.0.0.1:3458:8080"]);
  assert.deepEqual(miwu.volumes, ["miwu-data:/data"]);
  assert.equal(volumes["miwu-data"].name, "miwu-data");
});
