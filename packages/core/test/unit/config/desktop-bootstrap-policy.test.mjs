import assert from "node:assert/strict";
import test from "node:test";
import { desktopBootstrapPolicyFields, validateDesktopBootstrapPolicy } from "@ccr/core/contracts/desktop-bootstrap-policy.ts";

test("supports wildcard and precise hosts and a broad set of Desktop policy keys", () => {
  assert.ok(desktopBootstrapPolicyFields.length > 100);
  const input = { allowedEgressHosts: ["*"], sshHostAllowlist: ["dev.example.test"], claudeAiImport: { enabled: true }, modelPrefer1mContext: true };
  assert.deepEqual(validateDesktopBootstrapPolicy(input), input);
  assert.deepEqual(validateDesktopBootstrapPolicy({ coworkEgressAllowedHosts: ["registry.npmjs.org"] }), { coworkEgressAllowedHosts: ["registry.npmjs.org"] });
});

test("rejects malformed, conflicting, protected and prototype keys", () => {
  for (const input of [null, [], { allowedEgressHosts: "*" }, { allowedEgressHosts: [null] },
    { allowedEgressHosts: [], coworkEgressAllowedHosts: [] }, { inferenceGatewayApiKey: "bad" },
    { inferenceGatewayBaseUrl: "https://untrusted.example" }, { inferenceModels: [] }, { inferenceModelPricing: [] },
    { inferenceModelPricingMultiplier: 1.01 }, { builtinBrowserDefaultDomainPolicy: "unknown" },
    JSON.parse('{"claudeAiImport":{"__proto__":{"bad":true}}}'), { builtinBrowserBlockedDomains: [Infinity] }]) {
    assert.throws(() => validateDesktopBootstrapPolicy(input));
  }
});

test("Claude import policy flags accept only booleans", () => {
  const policy = { claudeAiImport: { enabled: false, automatic3pImport: true, exportEnabled: false } };
  assert.deepEqual(validateDesktopBootstrapPolicy(policy), policy);
  for (const flag of Object.keys(policy.claudeAiImport)) {
    assert.throws(() => validateDesktopBootstrapPolicy({ claudeAiImport: { [flag]: "false" } }),
      new RegExp(`claudeAiImport\.${flag}`));
  }
});
