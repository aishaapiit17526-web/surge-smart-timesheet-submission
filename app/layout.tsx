import type { Metadata } from "next";
import { ThemeProvider } from "@/components/theme-provider";
import { instrumentSans, interTight } from "@/lib/fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Surge Smart Timesheet",
    template: "%s · Surge Smart Timesheet",
  },
  description: "Plan, track and approve work at Surge.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: next-themes adds the theme class to <html>
    // before React loads, so the server and browser markup differ on purpose.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${interTight.variable} ${instrumentSans.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col font-sans">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
