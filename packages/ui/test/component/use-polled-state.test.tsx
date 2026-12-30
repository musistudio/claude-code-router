import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { preserveEqualViewSnapshot } from "@miwu/ui/pages/home/shared/polling.ts";
import { usePolledState } from "@miwu/ui/pages/home/shared/use-polled-state.ts";

test("identical polls never dispatch a React update, including timestamp-only changes", () => {
  let renders = 0;
  function Probe() {
    const [snapshot, publish] = usePolledState({ generatedAt: "start", rows: [1] }, preserveEqualViewSnapshot);
    renders++;
    // A render-phase dispatch schedules another pass even for an updater
    // returning the current state. This catches comparisons made too late.
    if (renders === 1) {
      for (let i = 0; i < 900; i++) publish({ generatedAt: String(i), rows: [1] });
    }
    return <span>{snapshot.generatedAt}</span>;
  }
  assert.equal(renderToStaticMarkup(<Probe />), "<span>start</span>");
  assert.equal(renders, 1);
});

test("a functional update uses the latest published poll before React commits", () => {
  function Probe() {
    const [value, publish] = usePolledState({ profiles: ["a"] });
    if (value.profiles.length === 1) {
      publish({ profiles: ["b"] });
      publish(current => ({ profiles: [...current.profiles, "c"] }));
    }
    return <span>{value.profiles.join(",")}</span>;
  }
  assert.equal(renderToStaticMarkup(<Probe />), "<span>b,c</span>");
});
