import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Custom elevations occupy the same slot as Tailwind's built-in shadows.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      shadow: ["keycap", "recessed", "thumb", "control", "card", "card-hover", "card-elevated", "modal"]
    }
  }
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
