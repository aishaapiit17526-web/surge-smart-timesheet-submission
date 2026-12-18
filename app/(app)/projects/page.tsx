import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import {
  ProjectCardList,
  ProjectsEmptyState,
} from "@/components/projects/project-card";
import { requireEmployee } from "@/lib/permissions";
import { listEmployeeProjects } from "@/server/projects";

export const metadata: Metadata = { title: "My projects" };

// Shows the signed-in person's own projects, so it is built on every request
export const instant = false;

export default async function ProjectsPage() {
  const employee = await requireEmployee();
  const projects = await listEmployeeProjects(employee.id);

  return (
    <>
      <PageHeader title="My projects" />

      {projects.length === 0 ? (
        <ProjectsEmptyState message="You're not on any projects yet." />
      ) : (
        <ProjectCardList
          projects={projects}
          // The PM manages the team (sets roles); everyone else can look
          linkLabel={(project) =>
            project.managerId === employee.id ? "Manage team" : "View team"
          }
        />
      )}
    </>
  );
}
