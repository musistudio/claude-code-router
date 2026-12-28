import assert from "node:assert/strict";
import test from "node:test";
import { buildAgentCommands, filterCommands } from "@miwu/ui/pages/home/components/command-palette.tsx";

test("agent search launches the selected profile and surface or opens its settings", () => {
  const calls: unknown[] = [];
  const options: Parameters<typeof buildAgentCommands>[0] = {
    profiles: [
      { agent: "omp", id: "omp-main", name: "Oh My Pi", enabled: true, model: "" },
      { agent: "pi", id: "pi-main", name: "Pi", enabled: false, model: "" },
      { agent: "codex", id: "dev", name: "Work", enabled: true, surface: "auto", model: "" },
      { agent: "kimi", id: "kimi-main", name: "Kimi", enabled: true, model: "" }
    ],
    busy: false,
    runtime: { profiles: [] },
    onLaunch: (index, surface) => calls.push([index, surface]),
    onInspect: index => calls.push([index])
  };
  const commands = buildAgentCommands(options, value => value);
  assert.deepEqual(filterCommands(commands, "work").map(item => item.icon), ["codex", "codex", "codex"]);
  assert.equal(filterCommands(commands, "pi-main")[0].icon, "pi");
  const nav = { ...commands[0], group: "navigation" as const, label: "API KEY", keywords: "" };
  assert.equal(filterCommands(commands, "oh-my-pi")[0].meta, "Launch CLI");
  const pi = filterCommands([nav, ...commands], "pi");
  assert.equal(pi[0].label, "Pi");
  assert.equal(pi[0].meta, "Settings");
  pi[0].onSelect();
  filterCommands(commands, "work app")[0].onSelect();
  filterCommands(commands, "codex cli")[0].onSelect();
  assert.equal(filterCommands(commands, "kimi app").length, 0);
  filterCommands(commands, "启动 kimi")[0].onSelect();
  assert.deepEqual(calls, [[1], [2, "app"], [2, "cli"], [3, "cli"]]);

  options.runtime.profiles.push({
    agent: "codex", profileId: "dev", profileName: "Work", startedAt: "", state: "running", surface: "cli"
  });
  const running = buildAgentCommands(options, value => value);
  assert.deepEqual(filterCommands(running, "work").map(item => item.meta), ["Launch App", "Settings"]);
  const busy = buildAgentCommands({ ...options, busy: true }, value => value);
  assert.equal(filterCommands(busy, "launch").length, 0);
});
