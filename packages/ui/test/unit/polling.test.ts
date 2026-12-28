import assert from "node:assert/strict";
import test from "node:test";
import { preserveEqualPollingSnapshot, preserveEqualViewSnapshot, startVisiblePolling } from "@miwu/ui/pages/home/shared/polling.ts";

test("polling snapshots preserve the current reference when nested content is unchanged", () => {
  const current = {
    profiles: [
      {
        botGateway: { outboxCount: 0, state: "connected" },
        profileId: "zcode",
        state: "running"
      }
    ]
  };
  const next = {
    profiles: [
      {
        state: "running",
        profileId: "zcode",
        botGateway: { state: "connected", outboxCount: 0 }
      }
    ]
  };

  assert.equal(preserveEqualPollingSnapshot(current, next), current);
});

test("polling snapshots use the next reference when nested content changes", () => {
  const current = {
    profiles: [{ profileId: "zcode", state: "running" }]
  };
  const next = {
    profiles: [{ profileId: "zcode", state: "stopped" }]
  };

  assert.equal(preserveEqualPollingSnapshot(current, next), next);
});

test("polling snapshots treat array order as meaningful", () => {
  const current = { targetHosts: ["api.openai.com", "chatgpt.com"] };
  const next = { targetHosts: ["chatgpt.com", "api.openai.com"] };

  assert.equal(preserveEqualPollingSnapshot(current, next), next);
});

test("view snapshots ignore only the outer generation timestamp", () => {
  const current = { generatedAt: "first", rows: [{ generatedAt: "original", count: 1 }] };
  const same = { ...structuredClone(current), generatedAt: "second" };
  assert.equal(preserveEqualViewSnapshot(current, same), current);
  same.rows[0].generatedAt = "updated";
  assert.equal(preserveEqualViewSnapshot(current, same), same);
});

test("polling sleeps while hidden and never queues behind a slow request", async (t) => {
  const page = Object.assign(new EventTarget(), { hidden: true });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  Object.defineProperty(globalThis, "document", { configurable: true, value: page });
  Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "window");
  });
  const calls: boolean[] = [];
  let finish!: () => void;
  const poll = startVisiblePolling((foreground) => {
    calls.push(foreground);
    return new Promise<void>((resolve) => { finish = resolve; });
  }, 5000);
  t.mock.timers.tick(20000);
  assert.deepEqual(calls, []);
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  poll.refresh();
  t.mock.timers.tick(20000);
  assert.deepEqual(calls, [true]);
  finish();
  await Promise.resolve();
  t.mock.timers.tick(4999);
  assert.deepEqual(calls, [true]);
  t.mock.timers.tick(1);
  assert.deepEqual(calls, [true, false]);
  finish();
  await Promise.resolve();
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(10000);
  assert.equal(calls.length, 2);
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls.length, 3);
  poll.stop();
  finish();
  await Promise.resolve();
  page.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(10000);
  assert.equal(calls.length, 3);
});

test("native hide and restore pause polling even if Chromium still reports a visible page", async (t) => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  let notify!: (visible: boolean) => void;
  let subscribed = false;
  const miwu = {
    onWindowVisibilityChanged(callback: typeof notify) {
      subscribed = true;
      notify = callback;
      callback(false);
      return () => { subscribed = false; };
    }
  };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  Object.defineProperty(globalThis, "document", { configurable: true, value: page });
  Object.defineProperty(globalThis, "window", { configurable: true, value: { miwu, setTimeout, clearTimeout } });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "window");
  });
  let calls = 0;
  const poll = startVisiblePolling(() => { calls++; }, 5000);
  t.mock.timers.tick(6000);
  assert.equal(calls, 0);
  notify(true);
  await Promise.resolve();
  notify(true);
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls, 1);
  notify(false);
  t.mock.timers.tick(6000);
  assert.equal(calls, 1);
  page.hidden = true;
  notify(true);
  assert.equal(calls, 1);
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls, 2);
  poll.stop();
  assert.equal(subscribed, false);
});
