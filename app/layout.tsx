import type { Metadata } from "next";
import { ThemeProvider } from "@/components/theme-provider";
import { instrumentSans, interTight } from "@/lib/fonts";
import { TEXT_SIZE_SCRIPT } from "@/lib/text-size";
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
    // suppressHydrationWarning: next-themes adds the theme class to <html>,
    // and the text size script data-text-size, before React loads, so the
    // server and browser markup differ on purpose.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${interTight.variable} ${instrumentSans.variable} h-full antialiased`}
    >
      <head>
        {/* Settings > Accessibility > Text size, set before the page paints */}
        <script dangerouslySetInnerHTML={{ __html: TEXT_SIZE_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col font-sans">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
