import { motionOffset, uiTransition } from "./tokens";

type Reduced = boolean | null;

function surface(reduced: Reduced, y: number, enter: "panel" | "popover", leave: "exit" | "feedback" | "panel") {
  const hidden = { opacity: 0, y: reduced ? 0 : y };
  return {
    initial: reduced ? false as const : hidden,
    animate: { opacity: 1, y: 0, transition: uiTransition(enter, reduced) },
    exit: { ...hidden, transition: uiTransition(leave, reduced) }
  };
}

export function dialogMotion(reduced: Reduced, depth: number) {
  const panel = surface(reduced, motionOffset.panel, "panel", "exit");
  return {
    ...panel,
    animate: { ...panel.animate, scale: reduced ? 1 : Math.max(0.96, 1 - depth * 0.015) }
  };
}

export const backdropMotion = (reduced: Reduced) => ({
  initial: reduced ? false as const : { opacity: 0 },
  animate: { opacity: 1, transition: uiTransition("panel", reduced) },
  exit: { opacity: 0, transition: uiTransition("exit", reduced) }
});

export const popoverMotion = (reduced: Reduced, placement: "above" | "below") =>
  surface(reduced, placement === "above" ? motionOffset.popover : -motionOffset.popover, "popover", "feedback");

// Toasts are anchored to the top edge in CCR.
export const toastMotion = (reduced: Reduced) => surface(reduced, -motionOffset.panel, "panel", "panel");

export function fadeMotion(reduced: Reduced, role: "feedback" | "popover" = "feedback", visible = false) {
  return {
    initial: reduced || visible ? false as const : { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
    transition: uiTransition(role, reduced)
  };
}

export function iconMotion(reduced: Reduced) {
  const hidden = { opacity: 0, scale: reduced ? 1 : 0.88 };
  return {
    initial: reduced ? false as const : hidden,
    animate: { opacity: 1, scale: 1 },
    exit: hidden,
    transition: uiTransition("feedback", reduced)
  };
}

export function disclosureMotion(reduced: Reduced) {
  const hidden = { height: 0, opacity: 0 };
  return {
    initial: reduced ? false as const : hidden,
    animate: { height: "auto", opacity: 1 },
    exit: hidden,
    transition: uiTransition("popover", reduced)
  };
}

export function editorMotion(reduced: Reduced, from: number, width: number) {
  return {
    initial: { opacity: 0.92, width: from },
    animate: { opacity: 1, width },
    exit: { opacity: 0, width },
    transition: { opacity: uiTransition("feedback", reduced), width: uiTransition("panel", reduced) }
  };
}

export const expandMotion = (reduced: Reduced, width: number) => ({
  initial: { width: 0 },
  animate: { width },
  transition: uiTransition("panel", reduced)
});
