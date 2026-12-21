import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { InfoIcon } from "@/components/layout/icons";
import { EMPLOYMENT_TYPE_LABELS } from "@/lib/employees";
import { requireEmployee } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { photoUrl } from "@/lib/profile-photo";
import { PhotoEditor } from "./photo-editor";

export const metadata: Metadata = { title: "My profile" };

// The signed-in person's own details, so there is nothing to prerender
export const instant = false;

/**
 * My profile: the signed-in person's work details, which HR sets and they
 * can only read, and their profile photo, which they can add, edit or
 * remove themselves. Opened from the account menu at the bottom of the
 * sidebar.
 */
export default async function ProfilePage() {
  const employee = await requireEmployee();

  const [department, photo] = await Promise.all([
    prisma.department.findUnique({
      where: { id: employee.departmentId },
      select: { name: true, head: { select: { fullName: true } } },
    }),
    prisma.employeePhoto.findUnique({
      where: { employeeId: employee.id },
      select: { updatedAt: true },
    }),
  ]);
  const hrEmail = process.env.NEXT_PUBLIC_HR_EMAIL?.trim() ?? "";

  const details: { label: string; value: string }[] = [
    { label: "Full name", value: employee.fullName },
    { label: "Employee number", value: employee.employeeNo },
    { label: "Work email", value: employee.email },
    { label: "Job title", value: employee.jobTitle },
    { label: "Department", value: department?.name ?? "—" },
    { label: "Department head", value: department?.head?.fullName ?? "—" },
    {
      label: "Employment type",
      value: EMPLOYMENT_TYPE_LABELS[employee.employmentType] ?? employee.employmentType,
    },
  ];

  return (
    <>
      <PageHeader title="My profile" />

      {/* relative z-20: the photo pop-up opens over the cards below it.
          Each glass card is a layer of its own, so without this the next
          card would cover the pop-up. */}
      <section
        aria-label="Summary"
        className="glass relative z-20 flex flex-wrap items-center gap-5 rounded-[22px] p-6"
      >
        <PhotoEditor
          name={employee.fullName}
          photoUrl={photo ? photoUrl(employee.id, photo.updatedAt) : null}
        />
        <div className="min-w-0 flex-[1_1_260px]">
          <h2 className="font-heading text-ink m-0 text-2xl font-semibold wrap-break-word">
            {employee.fullName}
          </h2>
          <p className="text-body m-0 mt-1 text-sm">
            {employee.jobTitle}
            {department ? ` · ${department.name}` : ""}
          </p>
          <p className="m-0 mt-2.5">
            <span className="bg-status-active-bg text-status-active-text rounded-full px-2.5 py-1 text-xs">
              Active
            </span>
          </p>
        </div>
      </section>

      <section
        aria-labelledby="work-details"
        className="glass rounded-[22px] px-6 pt-[22px] pb-2"
      >
        <h2 id="work-details" className="text-ink m-0 text-[15px] font-semibold">
          Work details
        </h2>
        <dl className="desktop:grid-cols-2 m-0 mt-3 grid grid-cols-1 gap-x-8">
          {details.map((item) => (
            <div key={item.label} className="border-row-line border-t py-3.5">
              <dt className="text-sub text-xs">{item.label}</dt>
              <dd className="text-ink m-0 mt-1 text-[14.5px] font-medium wrap-anywhere">
                {item.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <div
        role="note"
        className="border-ink/8 bg-surface/55 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border px-[18px] py-3.5"
      >
        <span className="text-body flex">
          <InfoIcon />
        </span>
        <p className="text-body m-0 min-w-0 flex-[1_1_320px] text-[13px]">
          Your work details come from HR. If something is wrong, such as your
          job title or department, ask HR to change it.
        </p>
        {hrEmail && (
          <a
            href={`mailto:${hrEmail}?subject=${encodeURIComponent("Please update my details")}`}
            className="focus-ring border-ink/18 text-ink inline-flex min-h-11 items-center rounded-full border px-[18px] text-[13px] font-medium no-underline"
          >
            Contact HR
          </a>
        )}
      </div>
    </>
  );
}
