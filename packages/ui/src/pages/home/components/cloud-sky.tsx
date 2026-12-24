import { memo } from "react";

// Keep the curves at the edges of the window, clear of the sign-in controls.
export const CloudSky = memo(function CloudSky() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_38%,#fff_12%,#f3f9ff_49%,#deeeff_81%,#c8e3ff)] dark:bg-[radial-gradient(ellipse_at_50%_38%,#1b2941,#0e182a_60%,#10264a)]" />
      <svg viewBox="0 0 1440 780" preserveAspectRatio="none" className="absolute inset-0 size-full dark:opacity-50">
        <defs>
          <linearGradient id="sky-left" x2="0.85" y2="0.5">
            <stop stopColor="#5caaff" stopOpacity=".54" />
            <stop offset=".42" stopColor="#80ceff" stopOpacity=".34" />
            <stop offset="1" stopColor="#c3eaff" stopOpacity=".04" />
          </linearGradient>
          <linearGradient id="sky-right" x1="1" y1="0" x2=".25" y2="1">
            <stop stopColor="#73ccff" stopOpacity=".26" />
            <stop offset=".55" stopColor="#548bff" stopOpacity=".46" />
            <stop offset="1" stopColor="#94bdff" stopOpacity=".04" />
          </linearGradient>
          <linearGradient id="sky-base" x1=".5" y1="0" x2=".5" y2="1">
            <stop stopColor="#fff" stopOpacity=".75" />
            <stop offset="1" stopColor="#92d3ff" stopOpacity=".08" />
          </linearGradient>
        </defs>
        <path fill="url(#sky-left)" d="M0 350C270 425 305 764 810 720S1230 445 1440 490V780H0Z" />
        <path fill="url(#sky-right)" d="M1440 290C1210 326 1140 702 740 675S207 481 0 554V780H1440Z" />
        <g fill="none" stroke="white" strokeWidth="1.1">
          {Array.from({ length: 38 }, (_, i) => (
            <path key={i} opacity={0.55 - i * 0.012}
              d={`M-10 ${348 + i * 8} C270 ${425 + i * 10} ${305 + i * 5} ${764 - i * 6} 810 ${720 + i * 2} S1230 ${445 + i * 7} 1450 ${490 + i * 4}`} />
          ))}
          {Array.from({ length: 32 }, (_, i) => (
            <path key={i} opacity={0.58 - i * 0.015}
              d={`M1450 ${288 + i * 10} C1210 ${326 + i * 15} ${1140 - i * 3} ${702 - i * 6} 740 ${675 + i * 4} S207 ${481 + i * 11} -10 ${554 + i * 2}`} />
          ))}
        </g>
        <path fill="url(#sky-base)" d="M0 626C395 453 826 922 1440 532V780H0Z" />
      </svg>
    </div>
  );
});
