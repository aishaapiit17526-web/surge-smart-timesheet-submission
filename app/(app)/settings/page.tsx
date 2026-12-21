import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { TextSizePicker } from "./text-size-picker";
import { ThemePicker } from "./theme-picker";

export const metadata: Metadata = { title: "Settings" };

const SECTION_CLASS = "glass flex flex-col gap-4 rounded-[22px] px-6 py-[22px]";
const HEADING_CLASS = "m-0 font-heading text-lg font-semibold text-ink";

export default function SettingsPage() {
  return (
    <>
      <PageHeader
        title="Settings"
        description="Appearance, accessibility and the tools connected to your timesheet."
      />

      <section aria-labelledby="appearance-heading" className={SECTION_CLASS}>
        <div className="flex flex-col gap-1">
          <h2 id="appearance-heading" className={HEADING_CLASS}>
            Appearance
          </h2>
          <p className="text-sub m-0 text-sm">
            Choose light, dark, or follow your device.
          </p>
        </div>
        <ThemePicker />
      </section>

      <section aria-labelledby="accessibility-heading" className={SECTION_CLASS}>
        <div className="flex flex-col gap-1">
          <h2 id="accessibility-heading" className={HEADING_CLASS}>
            Accessibility
          </h2>
          <p className="text-sub m-0 text-sm">
            Text size: makes everything in the app bigger. It is kept in this
            browser.
          </p>
        </div>
        <TextSizePicker />
      </section>

      <section aria-labelledby="connections-heading" className={SECTION_CLASS}>
        <div className="flex flex-col gap-1">
          <h2 id="connections-heading" className={HEADING_CLASS}>
            Connections
          </h2>
          <p className="text-sub m-0 text-sm">
            Jira, GitHub and Outlook can add work to your timesheet once IT
            approves them.
          </p>
        </div>
        <Link
          href="/settings/connections"
          className="focus-ring text-link inline-flex min-h-11 items-center gap-1.5 self-start rounded-full text-sm font-medium no-underline hover:underline"
        >
          Manage connections
          <span aria-hidden="true">→</span>
        </Link>
      </section>
    </>
  );
}
