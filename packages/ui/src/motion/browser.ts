import { motionMs } from "./tokens";

// The browser renderer injects its own spinner keyframes.
export const browserMotionCss = `
  .spin {
    animation: spin ${motionMs.spin}ms linear infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .spin {
      animation: none;
    }
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
`;
