import assert from "node:assert/strict";
import test from "node:test";
import { dialogMotion, popoverMotion } from "@ccr/ui/motion/presets.ts";
import { cssEase, motionMs, motionOffset, motionVariables, uiTransition } from "@ccr/ui/motion/tokens.ts";

test("motion durations agree across the stylesheet and Motion for React", () => {
  const css = motionVariables();
  const reduced = motionVariables(true);
  for (const role of Object.keys(motionMs) as Array<keyof typeof motionMs>) {
    assert.equal(css[`--ui-duration-${role}`], `${motionMs[role]}ms`);
    assert.equal(uiTransition(role).duration, motionMs[role] / 1000);
    assert.equal(reduced[`--ui-duration-${role}`], "0ms");
    assert.equal(uiTransition(role, true).duration, 0);
  }
  assert.equal(css["--ui-ease-out"], cssEase());
  assert.equal(reduced["--ui-press-scale"], "1");
});

test("popovers travel from their anchor and reduced motion suppresses panel movement", () => {
  assert.equal(popoverMotion(false, "above").exit.y, motionOffset.popover);
  assert.equal(popoverMotion(false, "below").exit.y, -motionOffset.popover);
  assert.equal(dialogMotion(true, 2).initial, false);
  assert.equal(dialogMotion(true, 2).animate.scale, 1);
  assert.equal(dialogMotion(true, 2).exit.y, 0);
});
