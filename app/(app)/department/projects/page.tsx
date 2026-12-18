import type { Metadata } from "next";
import { PeopleIcon } from "@/components/layout/icons";
import { PageHeader } from "@/components/layout/page-header";
import {
  ProjectCardList,
  ProjectsEmptyState,
} from "@/components/projects/project-card";
import { SystemRole } from "@/generated/prisma/enums";
import { requireRole } from "@/lib/permissions";
import { describePeopleWithoutProject } from "@/lib/project-team";
import {
  getDepartmentName,
  getProjectViewer,
  listDepartmentProjects,
  listPeopleWithoutProject,
} from "@/server/projects";

export const metadata: Metadata = { title: "Department projects" };

// Department Heads only, checked on every request (others are sent to
// /dashboard), so this page can't be prerendered or instant.
export const instant = false;

export default async function DepartmentProjectsPage() {
  const employee = await requireRole(SystemRole.DEPARTMENT_HEAD);
  const viewer = await getProjectViewer(employee);
  // A Department Head always leads a department (theirs, if no other is set)
  const departmentId = viewer.ledDepartmentId ?? employee.departmentId;

  const [departmentName, projects, withoutProject] = await Promise.all([
    getDepartmentName(departmentId),
    listDepartmentProjects(departmentId),
    listPeopleWithoutProject(departmentId, employee.id),
  ]);

  const callout = describePeopleWithoutProject(
    withoutProject.map((person) => person.fullName),
    departmentName ?? "your department",
  );

  return (
    <>
      <PageHeader title="Projects" />

      {callout && (
        <section
          aria-label="People without a project"
          className="glass rounded-[22px]"
        >
          <div className="flex flex-wrap items-center gap-4 px-[22px] py-[18px]">
            <span className="bg-chip text-body flex size-10 flex-none items-center justify-center rounded-[12px]">
              <PeopleIcon />
            </span>
            <div className="flex min-w-0 flex-[1_1_300px] flex-col">
              <p className="text-ink m-0 text-[15px] font-medium">
                {callout.title}
              </p>
              <p className="text-sub m-0 text-[13px]">{callout.detail}</p>
            </div>
          </div>
        </section>
      )}

      {projects.length === 0 ? (
        <ProjectsEmptyState
          message={`There are no projects in ${departmentName ?? "your department"} yet.`}
        />
      ) : (
        <ProjectCardList projects={projects} linkLabel={() => "Manage team"} />
      )}
    </>
  );
}
