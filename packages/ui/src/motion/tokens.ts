// Change this positive multiplier to retime all animations together.
// 0.8 shortens durations by 20%. Interaction delays stay independent.
export const durationScale = 1;

// Milliseconds for CSS and timers. Only Motion for React takes seconds.
const durations = {
  instant: 0,
  feedback: 90,
  press: 120,
  slide: 140,
  reorder: 150,
  popover: 160,
  exit: 160,
  panel: 200,
  sheet: 240,
  stagger: 40,
  morph: 300,
  spin: 1000,
  shimmer: 1350,
  working: 1600,
  // Choreographed effects keep their individual rhythms.
  "demo-pointer": 480,
  "demo-typing": 55,
  "brand-sweep": 620,
  locate: 2000
} as const;

export const motionMs = Object.fromEntries(
  Object.entries(durations).map(([role, ms]) => [role, Math.round(ms * durationScale)])
) as Record<keyof typeof durations, number>;

export const motionCurves = {
  out: [0.23, 1, 0.32, 1],
  breathe: [0.42, 0, 0.58, 1],
  "in-out": [0.77, 0, 0.175, 1],
  playful: [0.2, 1.1, 0.3, 1],
  pointer: [0.45, 1.15, 0.5, 1],
  drawer: [0.215, 0.61, 0.355, 1]
} as const;

export const motionOffset = { popover: 4, panel: 8, drawer: 16 } as const;
export const interaction = {
  tooltipDelay: 180,
  tooltipWarmWindow: 320,
  tooltipCloseDelay: 80,
  hoverBridgePx: 6,
  demoSettle: 100,
  settleBuffer: 20
} as const;
export const pressScale = 0.97;

export function uiTransition(
  role: keyof typeof motionMs,
  reduced: boolean | null = false,
  curve: keyof typeof motionCurves = "out"
) {
  return { duration: reduced ? 0 : motionMs[role] / 1000, ease: motionCurves[curve] };
}

export function cssEase(curve: keyof typeof motionCurves = "out") {
  return `cubic-bezier(${motionCurves[curve].join(", ")})`;
}

export function motionVariables(reduced = false) {
  const tokens: Record<string, string> = { "--ui-press-scale": String(reduced ? 1 : pressScale) };
  for (const [role, ms] of Object.entries(motionMs)) {
    tokens[`--ui-duration-${role}`] = `${reduced ? 0 : ms}ms`;
  }
  for (const name of Object.keys(motionCurves) as Array<keyof typeof motionCurves>) {
    tokens[`--ui-ease-${name}`] = cssEase(name);
  }
  for (const [role, px] of Object.entries(motionOffset)) {
    tokens[`--ui-offset-${role}`] = `${px}px`;
  }
  return tokens;
}

