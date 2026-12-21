/**
 * Development only: points a project's approved GitHub connection at another
 * repository, e.g. the test repository instead of the team seed's sample
 * name. The app has no "change repository" button yet (an approved
 * connection can't be requested again).
 *
 *   npx tsx prisma/set-github-repo.ts EDU surge-timesheet-demo/edutrack
 *
 * Changes only that project's latest approved GitHub request. Nothing else
 * is touched. Never run it on a shared or live database.
 */
import "dotenv/config";
import { getTargetError, normalizeTarget } from "@/lib/connectors";
import { prisma } from "@/lib/prisma";

async function main() {
  const [projectCode, rawRepo] = process.argv.slice(2);
  if (!projectCode || !rawRepo) {
    throw new Error("Usage: npx tsx prisma/set-github-repo.ts EDU owner/repo");
  }
  const repo = normalizeTarget("GITHUB", rawRepo);
  const problem = getTargetError("GITHUB", repo);
  if (problem) throw new Error(problem);

  const project = await prisma.project.findUnique({
    where: { code: projectCode.toUpperCase() },
    select: { id: true, name: true },
  });
  if (!project) throw new Error(`No project with the code ${projectCode}`);

  const request = await prisma.connectorRequest.findFirst({
    where: { projectId: project.id, connector: "GITHUB", status: "APPROVED" },
    orderBy: { createdAt: "desc" },
    select: { id: true, target: true },
  });
  if (!request) {
    throw new Error(
      `${project.name} has no approved GitHub request. Request it as the PM and approve it as IT first.`,
    );
  }

  await prisma.connectorRequest.update({
    where: { id: request.id },
    data: { target: repo },
  });
  console.log(`${project.name}: GitHub ${request.target} -> ${repo}`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
