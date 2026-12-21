// Decorative background behind the signed-in app, from the design: a soft
// red glow at the bottom, faint guide lines and a grey curve. Colours come
// from the theme variables in globals.css.

export function AppBackground() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
    >
      <div
        className="absolute bottom-[-320px] left-[22%] h-[640px] w-[1100px]"
        style={{
          background:
            "radial-gradient(closest-side, var(--glow-low), transparent)",
        }}
      
      
      />
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 h-full w-full"
        focusable="false"
      >
        <path
          d="M0 400 H1440 M0 560 H1440 M0 700 H1440"
          strokeWidth={1}
          style={{ stroke: "var(--guide-line)" }}
        />
        <path
          d="M-10 860 C240 850 400 800 560 770 S900 660 1060 600 S1300 470 1450 430"
          fill="none"
          strokeWidth={1.5}
          style={{ stroke: "var(--curve)" }}
        />
      </svg>
    </div>
  );
}
