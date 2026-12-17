// Decorative background behind the signed-in app, from the design: two soft
// red glows, faint guide lines, a grey curve and the stepped red line with
// square markers. Colours come from the theme variables in globals.css.

const MARKERS: Array<[number, number]> = [
  [295, 815],
  [435, 695],
  [635, 695],
  [775, 555],
  [975, 555],
  [1115, 395],
];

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
      <div
        className="absolute top-[-260px] right-[-200px] h-[560px] w-[760px]"
        style={{
          background:
            "radial-gradient(closest-side, var(--glow-high), transparent)",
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
        <path
          d="M-10 820 H300 C360 820 380 700 440 700 H640 C700 700 720 560 780 560 H980 C1040 560 1060 400 1120 400 H1450"
          fill="none"
          strokeWidth={3}
          strokeOpacity={0.35}
          style={{ stroke: "var(--brand)" }}
        />
        {MARKERS.map(([x, y]) => (
          <rect
            key={`${x}-${y}`}
            x={x}
            y={y}
            width={10}
            height={10}
            style={{ fill: "var(--marker)" }}
          />
        ))}
      </svg>
    </div>
  );
}
