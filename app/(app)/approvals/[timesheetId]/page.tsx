import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireEmployee } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { getReviewDetail } from "@/server/timesheet-approvals/queries";
import { ReviewScreen } from "./review-screen";

export const metadata: Metadata = { title: "Review timesheet" };
export const instant = false;

export default async function ReviewPage({
  params,
}: PageProps<"/approvals/[timesheetId]">) {
  const employee = await requireEmployee();
  const { timesheetId } = await params;
  const detail = await getReviewDetail(employee, timesheetId);

  if (!detail) {
    // Your own week is on My timesheet; nobody reviews their own hours
    const own = await prisma.timesheet.findFirst({
      where: { id: timesheetId, employeeId: employee.id },
      select: { weekStart: true },
    });
    if (own) {
      redirect(`/timesheet?week=${own.weekStart.toISOString().slice(0, 10)}`);
    }
    // Not found, or not this person's to review: the same answer for both
    notFound();
  }

  return <ReviewScreen detail={detail} />;
}
