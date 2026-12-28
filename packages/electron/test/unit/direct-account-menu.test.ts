import assert from "node:assert/strict";
import test from "node:test";
import { directAccountMenu } from "@miwu/electron/main/direct-account-menu.ts";

test("tray sends the displayed vendor and revision and lets users reset a missing login", () => {
  const clicks: unknown[] = [];
  const menu = directAccountMenu(true, [
    { vendor: "claude-code", id: "a", label: "A&B" },
    { vendor: "claude-code", id: "b", label: "Personal" }
  ], { revision: 9, defaults: { "claude-code": "a", codex: "missing" } }, (...args) => clicks.push(args));
  assert.deepEqual(menu.map(item => item.label), ["Claude Code · A&&B", "Codex · 不可用"]);
  const [claude, codex] = menu.map(item => {
    assert.ok(Array.isArray(item.submenu));
    return item.submenu;
  });
  assert.deepEqual(claude.map(row => row.checked), [false, true, false]);
  assert.equal(codex[0].label, "跟随系统");
  (claude[2].click as () => void)();
  (codex[0].click as () => void)();
  assert.deepEqual(clicks, [["claude-code", "b", 9], ["codex", null, 9]]);
  assert.deepEqual(directAccountMenu(false, [], { defaults: {}, revision: 0 }, () => {}), []);
});
