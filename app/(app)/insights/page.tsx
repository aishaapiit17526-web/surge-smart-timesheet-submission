import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";

export const metadata: Metadata = { title: "Insights" };

export default function InsightsPage() {
  return (
    <PageHeader
      title="Insights"
      description="Where your time went, week by week."
    />
  );
}
