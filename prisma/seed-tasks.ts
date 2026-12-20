/**
 * Sample tasks for the timesheet grid, so the grid has rows before the
 * Project Manager's Tasks tab and the Jira task sync are built.
 *
 *   npm run seed:tasks
 *
 * Adds the EduTrack (EDU) and FitPulse (FIT) tasks below, matched to the
 * test Jira issues. Safe to run many times: each task is found by its
 * project and key first, then updated. Nothing else is changed, so the
 * work emails set through HR stay as they are.
 */
import "dotenv/config";
import { prisma } from "@/lib/prisma";

const TASKS: {
  projectCode: string;
  key: string;
  title: string;
  status: string;
  /** employeeNo of the person it is assigned to */
  assignee: string | null;
}[] = [
  { projectCode: "EDU", key: "EDU-1", title: "Login page validation", status: "In Progress", assignee: "SG-006" },
  { projectCode: "EDU", key: "EDU-3", title: "Password reset email", status: "In Progress", assignee: "SG-007" },
  { projectCode: "EDU", key: "EDU-5", title: "Course list loading spinner", status: "To Do", assignee: "SG-008" },
  { projectCode: "EDU", key: "EDU-6", title: "Quiz result page", status: "To Do", assignee: "SG-006" },
  { projectCode: "FIT", key: "FIT-1", title: "Member sign-up screen", status: "In Progress", assignee: "SG-009" },
];

async function main() {
  for (const task of TASKS) {
    const project = await prisma.project.findUnique({
      where: { code: task.projectCode },
      select: { id: true, managerId: true },
    });
    if (!project) {
      console.log(`Skipped ${task.key}: no project ${task.projectCode}. Run npx prisma db seed first.`);
      continue;
    }
    const assignee = task.assignee
      ? await prisma.employeeProfile.findUnique({
          where: { employeeNo: task.assignee },
          select: { id: true },
        })
      : null;

    await prisma.projectTask.upsert({
      where: { projectId_key: { projectId: project.id, key: task.key } },
      update: { title: task.title, status: task.status, assigneeId: assignee?.id ?? null },
      create: {
        projectId: project.id,
        key: task.key,
        title: task.title,
        status: task.status,
        source: "JIRA",
        assigneeId: assignee?.id ?? null,
        createdById: project.managerId,
      },
    });
    console.log(`${task.key} ${task.title}${assignee ? ` -> ${task.assignee}` : ""}`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
