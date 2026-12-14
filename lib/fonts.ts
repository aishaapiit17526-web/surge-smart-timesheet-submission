import { Instrument_Sans, Inter_Tight } from "next/font/google";

// Surge design system fonts. Each exposes a CSS variable that pages can use.

// Headings: 600, plus 300 for light second lines.
export const interTight = Inter_Tight({
  subsets: ["latin"],
  weight: ["300", "600"],
  variable: "--font-inter-tight",
  display: "swap",
});

// Body text: 400 and 500.
export const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-instrument-sans",
  display: "swap",
});
