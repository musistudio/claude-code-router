import plugin from "tailwindcss/plugin";
import { motionVariables } from "./tokens";

export default plugin(({ addBase }) => {
  addBase({
    ":root": {
      ...motionVariables(),
      "--default-transition-duration": "var(--ui-duration-feedback)",
      "--default-transition-timing-function": "var(--ui-ease-out)",
      "--animate-spin": "spin var(--ui-duration-spin) linear infinite"
    },
    "@media (prefers-reduced-motion: reduce)": {
      ":root": { ...motionVariables(true), "--animate-spin": "none" }
    }
  });
});
