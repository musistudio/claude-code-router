import assert from "node:assert/strict";
import test from "node:test";
import { dialogMotion, drawerSlideMotion, extensionCardMotion, popoverMotion, rightDrawerMotion, tabContentMotion } from "@miwu/ui/motion/presets.ts";
import { cssEase, motionMs, motionOffset, motionVariables, uiTransition } from "@miwu/ui/motion/tokens.ts";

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

test("diagnostics drawer and tab presets respect direction and reduced motion", () => {
  assert.equal(drawerSlideMotion(false, "right").exit.x, motionOffset.drawer);
  assert.equal(drawerSlideMotion(false, "left").exit.x, -motionOffset.drawer);
  assert.equal(drawerSlideMotion(true, "right").initial, false);
  assert.equal(drawerSlideMotion(true, "right").exit.x, 0);
  assert.equal(tabContentMotion(false).animate.y, 0);
  assert.equal(tabContentMotion(true).initial, false);
  assert.equal(tabContentMotion(true).animate.transition.duration, 0);
});

test("right drawer slides fully offscreen on both sides of its visible state", () => {
  const drawer = rightDrawerMotion(false);
  assert.deepEqual(drawer.initial, { x: drawer.exit.x });
  assert.ok(parseFloat(drawer.exit.x) >= 100);
  assert.equal(drawer.animate.x, "0%");
  assert.ok(drawer.animate.transition.duration > 0);
  assert.ok(drawer.exit.transition.duration > 0);
  assert.equal(rightDrawerMotion(true).initial, false);
  assert.equal(rightDrawerMotion(true).exit.transition.duration, 0);
});

test("extension card preset honors reduced motion and reorder durations", () => {
  const normal = extensionCardMotion(false);
  assert.equal(normal.animate.y, 0);
  assert.equal(normal.animate.scale, 1);
  assert.equal(normal.transition.layout.duration, uiTransition("reorder", false).duration);
  const reduced = extensionCardMotion(true);
  assert.equal(reduced.initial, false);
  assert.equal(reduced.transition.layout.duration, 0);
  assert.equal(reduced.exit.transition.duration, 0);
});
