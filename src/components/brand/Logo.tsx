interface LogoProps {
  className?: string;
  /** Adds the amber neon glow — use on dark surfaces. */
  glow?: boolean;
}

/**
 * WatchClock mark: a clock face whose hands form a play triangle.
 * Pure SVG, no external assets, inherits currentColor so it themes for free.
 */
export function Logo({ className = "h-8 w-8", glow = false }: LogoProps) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="WatchClock"
      style={glow ? { filter: "drop-shadow(0 0 6px rgba(232,201,138,0.55))" } : undefined}
    >
      <defs>
        <linearGradient id="wc-ring" x1="8" y1="8" x2="40" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f0d9a8" />
          <stop offset="100%" stopColor="#c8873a" />
        </linearGradient>
      </defs>

      {/* Clock ring */}
      <circle cx="24" cy="24" r="19" stroke="url(#wc-ring)" strokeWidth="2.5" />

      {/* Hour ticks at 12 / 3 / 6 / 9 */}
      <path
        d="M24 7v3M41 24h-3M24 41v-3M7 24h3"
        stroke="url(#wc-ring)"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.75"
      />

      {/* Play triangle — reads as the clock's hands */}
      <path
        d="M20 16.5l11 7.5-11 7.5V16.5z"
        fill="url(#wc-ring)"
        strokeLinejoin="round"
      />
    </svg>
  );
}