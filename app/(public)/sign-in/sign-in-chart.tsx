import styles from "./sign-in.module.css";

// Paths from the design, drawn on a 1280 x 800 canvas.
const RED_STEPS =
  "M-10 740 H260 C320 740 340 640 400 640 H560 C620 640 640 520 700 520 H860 C920 520 940 380 1000 380 H1290";
const GREY_CURVE =
  "M-10 770 C200 770 300 730 420 712 S640 660 760 622 S1000 520 1290 470";

// Top-left corner of each 12px marker, and its "<pop delay>, <flash delay>".
// The flash delays line up with the pulse passing each marker.
const MARKERS = [
  { x: 254, y: 734, delay: "0.60s, 2.75s" },
  { x: 394, y: 634, delay: "0.78s, 3.02s" },
  { x: 554, y: 634, delay: "0.96s, 3.25s" },
  { x: 694, y: 514, delay: "1.14s, 3.50s" },
  { x: 854, y: 514, delay: "1.32s, 3.72s" },
  { x: 994, y: 374, delay: "1.50s, 3.98s" },
];

const GUIDE_LINES_Y = [380, 520, 640];

export function SignInChart() {
  return (
    <svg
      className={styles.chart}
      viewBox="0 0 1280 800"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
      focusable="false"
    >
      {GUIDE_LINES_Y.map((y) => (
        <line
          key={y}
          x1="0"
          y1={y}
          x2="1280"
          y2={y}
          stroke="#FFFFFF"
          strokeOpacity={0.05}
        />
      ))}

      <path
        className={styles.trace}
        pathLength={1}
        d={GREY_CURVE}
        fill="none"
        stroke="#8A8A8A"
        strokeWidth={2.5}
        style={{ animationDelay: "0.5s" }}
      />
      <path
        className={styles.trace}
        pathLength={1}
        d={RED_STEPS}
        fill="none"
        stroke="#E91D27"
        strokeWidth={4}
        strokeLinejoin="round"
      />

      <path
        className={styles.pulse}
        pathLength={1}
        d={RED_STEPS}
        fill="none"
        stroke="#FFFFFF"
        strokeWidth={4}
        strokeLinecap="round"
      />
      <path
        className={styles.pulse}
        pathLength={1}
        d={GREY_CURVE}
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity={0.7}
        strokeWidth={2.5}
        strokeLinecap="round"
        style={{ animationDelay: "3.3s" }}
      />

      {MARKERS.map((marker) => (
        <rect
          key={`${marker.x}-${marker.y}`}
          className={styles.marker}
          x={marker.x}
          y={marker.y}
          width={12}
          height={12}
          fill="#FFFFFF"
          style={{ animationDelay: marker.delay }}
        />
      ))}
    </svg>
  );
}
