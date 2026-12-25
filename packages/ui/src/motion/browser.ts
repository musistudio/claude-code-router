import { motionMs } from "./tokens";

// The standalone browser renderer does not load the application stylesheet.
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
