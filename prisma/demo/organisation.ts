/*
 * The demonstration organisation added on top of the team seed
 * (prisma/seed.ts): senior management, a full HR department, IT Operations,
 * Marketing, three more projects and the team memberships the approval
 * scenarios need. All fictional.
 *
 * Rules:
 * - Existing people, departments and projects are reused (found by employee
 *   number, name or code) and never changed, except that a department with
 *   NO head gets one: an existing Department Head-role member of it if there
 *   is exactly one (e.g. an HR head created in the app), otherwise a demo
 *   person. That link is recorded so cleanup can undo it.
 * - Everything this file creates has an id starting with "demo-org-".
 * - Nobody gets approval rights from a job title: authority comes from
 *   Department.headId, Project.managerId and TimesheetSeniorReviewer, as in
 *   the app.
 */
import type { CalendarNotificationType, SystemRole } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { TIME_ZONE, addDays, localDateTime, mondayOf } from "@/lib/timesheet/week";
import type { Log } from "./approval-scenarios";

export const ORG_PREFIX = "demo-org-";
const HEAD_LINK_ACTION = "DEMO_ORG_LINKED_DEPARTMENT_HEAD";
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

const DEPARTMENTS = ["Executive Office", "Marketing"];

interface Person {
  employeeNo: string;
  fullName: string;
  jobTitle: string;
  department: string;
  systemRole: SystemRole;
  /** Becomes this department's head when it has none */
  heads?: string;
  /** Only created when the department has no head and no head-role member */
  onlyIfDepartmentLacksHead?: boolean;
  /** Only created when nobody active holds this system role (e.g. the team seed's IT admin) */
  onlyIfNoActive?: SystemRole;
  isActive?: boolean;
}

export const PEOPLE: Person[] = [
  { employeeNo: "SG-201", fullName: "Anura Jayawardena", jobTitle: "Chief Operating Officer", department: "Executive Office", systemRole: "DEPARTMENT_HEAD", heads: "Executive Office" },
  { employeeNo: "SG-202", fullName: "Shanika Herath", jobTitle: "Head of Human Resources", department: "Human Resources", systemRole: "DEPARTMENT_HEAD", heads: "Human Resources", onlyIfDepartmentLacksHead: true },
  { employeeNo: "SG-203", fullName: "Malsha Gunasekara", jobTitle: "HR Executive", department: "Human Resources", systemRole: "HR" },
  { employeeNo: "SG-204", fullName: "Chathura Rathnayake", jobTitle: "Head of IT Operations", department: "IT Operations", systemRole: "DEPARTMENT_HEAD", heads: "IT Operations" },
  { employeeNo: "SG-205", fullName: "Lahiru Bandara", jobTitle: "Systems Administrator", department: "IT Operations", systemRole: "IT_ADMIN", onlyIfNoActive: "IT_ADMIN" },
  { employeeNo: "SG-206", fullName: "Dulani Karunaratne", jobTitle: "Head of Marketing", department: "Marketing", systemRole: "DEPARTMENT_HEAD", heads: "Marketing" },
  { employeeNo: "SG-207", fullName: "Sanjeewa Kumara", jobTitle: "Marketing Project Manager", department: "Marketing", systemRole: "PROJECT_MANAGER" },
  { employeeNo: "SG-208", fullName: "Thilini Wijeratne", jobTitle: "Digital Marketing Executive", department: "Marketing", systemRole: "EMPLOYEE" },
  { employeeNo: "SG-209", fullName: "Nuwan Pathirana", jobTitle: "IT Support Engineer", department: "IT Operations", systemRole: "EMPLOYEE" },
  // Left the company: still the PM of record of an older project (missing-reviewer demo)
  { employeeNo: "SG-210", fullName: "Pradeep Gamage", jobTitle: "Project Manager", department: "Technology", systemRole: "PROJECT_MANAGER", isActive: false },
];

interface DemoProject {
  code: string;
  name: string;
  clientName: string;
  department: string;
  managerNo: string;
  team: { employeeNo: string; role: string | null }[];
}

export const PROJECTS: DemoProject[] = [
  { code: "CRM", name: "Lanka Retail CRM Integration", clientName: "Lanka Retail Holdings", department: "Technology", managerNo: "SG-004",
    team: [
      { employeeNo: "SG-010", role: "QA Engineer" },
      { employeeNo: "SG-011", role: "Backend Developer" },
      { employeeNo: "SG-008", role: "Business Analyst" },
    ] },
  { code: "CAMP", name: "PulseFit Launch Campaign", clientName: "PulseFit Gyms", department: "Marketing", managerNo: "SG-207",
    team: [
      { employeeNo: "SG-208", role: null },
      { employeeNo: "SG-013", role: "UI/UX Designer" },
      { employeeNo: "SG-006", role: "Frontend Developer" },
    ] },
  { code: "BRAND", name: "Surge Brand Refresh", clientName: "Surge Global (internal)", department: "Design", managerNo: "SG-005",
    team: [{ employeeNo: "SG-013", role: "UI/UX Designer" }] },
  { code: "TEA", name: "Ceylon Tea Traders Portal", clientName: "Ceylon Tea Traders", department: "Technology", managerNo: "SG-210",
    team: [{ employeeNo: "SG-009", role: "Full-stack Developer" }] },
];

/** The senior reviewer of every Department Head except their own (see guide: unresolved) */
const SENIOR_REVIEWER_NO = "SG-201";

export interface OrgSummary {
  created: Record<string, number>;
  kept: Record<string, number>;
  notes: string[];
}

export async function ensureOrganisation(apply: boolean, log: Log): Promise<OrgSummary> {
  const created: Record<string, number> = { departments: 0, people: 0, headLinks: 0, projects: 0, memberships: 0, seniorReviewers: 0 };
  const kept: Record<string, number> = { departments: 0, people: 0, heads: 0, projects: 0, memberships: 0, seniorReviewers: 0 };
  const notes: string[] = [];
  const verb = apply ? "add " : "would add";

  // 1. Departments
  for (const name of DEPARTMENTS) {
    if (await prisma.department.findUnique({ where: { name } })) {
      kept.departments++;
      continue;
    }
    created.departments++;
    log(`${verb} department ${name}`);
    if (apply) await prisma.department.create({ data: { id: `${ORG_PREFIX}dept-${slug(name)}`, name } });
  }
  const departmentId = async (name: string) =>
    (await prisma.department.findUnique({ where: { name }, select: { id: true } }))?.id ?? null;

  // 2. People (an HR head only when HR has none and nobody in HR holds the role)
  for (const person of PEOPLE) {
    const existing = await prisma.employeeProfile.findUnique({ where: { employeeNo: person.employeeNo } });
    if (existing) {
      kept.people++;
      continue;
    }
    if (person.onlyIfNoActive) {
      const holder = await prisma.employeeProfile.findFirst({
        where: { systemRole: person.onlyIfNoActive, isActive: true },
        select: { employeeNo: true, fullName: true },
      });
      if (holder) {
        notes.push(`${holder.employeeNo} ${holder.fullName} is already the ${person.onlyIfNoActive} account, so ${person.employeeNo} ${person.fullName} isn't needed.`);
        continue;
      }
    }
    if (person.onlyIfDepartmentLacksHead) {
      const dept = await prisma.department.findUnique({
        where: { name: person.department },
        select: { headId: true, members: { where: { isActive: true, systemRole: "DEPARTMENT_HEAD" }, select: { employeeNo: true, fullName: true } } },
      });
      if (dept?.headId || (dept && dept.members.length > 0)) {
        notes.push(`${person.department} already has a Department Head (${dept.members.map((m) => `${m.employeeNo} ${m.fullName}`).join(", ") || "set"}), so ${person.employeeNo} ${person.fullName} isn't needed.`);
        continue;
      }
    }
    const email = `${person.fullName.toLowerCase().replace(/\s+/g, ".")}@surge-demo.example`;
    if (await prisma.employeeProfile.findUnique({ where: { email } })) {
      notes.push(`Skipped ${person.employeeNo}: the email ${email} belongs to someone else.`);
      continue;
    }
    created.people++;
    log(`${verb} ${person.employeeNo} ${person.fullName}, ${person.jobTitle} (${person.department})${person.isActive === false ? " [deactivated]" : ""}`);
    if (!apply) continue;
    const deptId = await departmentId(person.department);
    if (!deptId) throw new Error(`Department ${person.department} is missing. Run the team seed first.`);
    await prisma.employeeProfile.create({
      data: {
        id: `${ORG_PREFIX}emp-${person.employeeNo.toLowerCase()}`,
        employeeNo: person.employeeNo,
        fullName: person.fullName,
        email,
        jobTitle: person.jobTitle,
        systemRole: person.systemRole,
        departmentId: deptId,
        isActive: person.isActive ?? true,
      },
    });
  }

  // 3. Department heads: only where a department has none
  for (const dept of await prisma.department.findMany({
    include: { members: { where: { isActive: true, systemRole: "DEPARTMENT_HEAD" }, select: { id: true, employeeNo: true, fullName: true } } },
  })) {
    if (dept.headId) {
      kept.heads++;
      continue;
    }
    const demoHead = PEOPLE.find((p) => p.heads === dept.name);
    // People who hold the Department Head role in it, not counting demo people
    const roleHolders = dept.members.filter((m) => !m.id.startsWith(ORG_PREFIX));
    let head: { id: string; employeeNo: string; fullName: string } | null = null;
    if (roleHolders.length === 1) head = roleHolders[0];
    else if (roleHolders.length === 0 && demoHead) {
      head = await prisma.employeeProfile.findUnique({ where: { employeeNo: demoHead.employeeNo }, select: { id: true, employeeNo: true, fullName: true } });
      if (!head && !apply) head = { id: "", employeeNo: demoHead.employeeNo, fullName: demoHead.fullName };
    }
    if (!head) {
      notes.push(`${dept.name} has no Department Head${roleHolders.length > 1 ? " and several people hold the role" : ""}: set one in the app.`);
      continue;
    }
    if (await prisma.department.findFirst({ where: { headId: head.id || "-" } })) {
      notes.push(`${head.fullName} already heads another department, so ${dept.name} stays without a head.`);
      continue;
    }
    created.headLinks++;
    log(`${apply ? "set " : "would set"} Head of ${dept.name}: ${head.employeeNo} ${head.fullName}`);
    if (apply) {
      await prisma.$transaction([
        prisma.department.update({ where: { id: dept.id }, data: { headId: head.id } }),
        prisma.auditLog.create({
          data: { actorId: head.id, action: HEAD_LINK_ACTION, entityType: "Department", entityId: dept.id, details: { headId: head.id, by: "seed:demo" } },
        }),
      ]);
    }
  }

  // 4. Projects and their teams (the PM is on the team, as in the app)
  for (const project of PROJECTS) {
    const [manager, deptId, existing] = await Promise.all([
      prisma.employeeProfile.findUnique({ where: { employeeNo: project.managerNo }, select: { id: true } }),
      departmentId(project.department),
      prisma.project.findUnique({ where: { code: project.code } }),
    ]);
    if (existing) kept.projects++;
    else {
      created.projects++;
      log(`${verb} project ${project.code} ${project.name} (${project.department}, PM ${project.managerNo})`);
      if (apply) {
        if (!manager || !deptId) throw new Error(`Project ${project.code}: manager or department missing`);
        await prisma.project.create({
          data: { id: `${ORG_PREFIX}prj-${project.code.toLowerCase()}`, code: project.code, name: project.name, clientName: project.clientName, departmentId: deptId, managerId: manager.id },
        });
      }
    }
    const projectRow = await prisma.project.findUnique({ where: { code: project.code }, select: { id: true, managerId: true } });
    for (const member of [{ employeeNo: project.managerNo, role: "Project Manager" }, ...project.team]) {
      const employee = await prisma.employeeProfile.findUnique({ where: { employeeNo: member.employeeNo }, select: { id: true } });
      if (projectRow && employee) {
        const has = await prisma.projectAssignment.findUnique({ where: { projectId_employeeId: { projectId: projectRow.id, employeeId: employee.id } } });
        if (has) {
          kept.memberships++;
          continue;
        }
      }
      created.memberships++;
      if (apply && projectRow && employee) {
        await prisma.projectAssignment.create({
          data: {
            id: `${ORG_PREFIX}asg-${member.employeeNo.toLowerCase()}-${project.code.toLowerCase()}`,
            projectId: projectRow.id,
            employeeId: employee.id,
            assignedById: projectRow.managerId,
            projectRole: member.role,
            roleSetAt: member.role ? new Date() : null,
          },
        });
      }
    }
  }

  // 5. Senior reviewer for every Department Head except the senior manager's own
  const senior = await prisma.employeeProfile.findUnique({ where: { employeeNo: SENIOR_REVIEWER_NO }, select: { id: true, departmentId: true } });
  // The IT admin records the configuration (the senior reviewer if there is none)
  const assigner =
    (await prisma.employeeProfile.findFirst({ where: { systemRole: "IT_ADMIN", isActive: true }, orderBy: { employeeNo: "asc" }, select: { id: true } })) ?? senior;
  for (const dept of await prisma.department.findMany({ select: { id: true, name: true, headId: true, timesheetSeniorReviewer: true } })) {
    if (dept.name === "Executive Office") continue; // no approved rule: see the guide
    if (dept.timesheetSeniorReviewer) {
      kept.seniorReviewers++;
      continue;
    }
    if (senior && dept.headId === senior.id) continue;
    created.seniorReviewers++;
    log(`${apply ? "set " : "would set"} senior reviewer for the Head of ${dept.name}: ${SENIOR_REVIEWER_NO}`);
    if (apply && senior && assigner) {
      await prisma.timesheetSeniorReviewer.create({
        data: { id: `${ORG_PREFIX}senior-${slug(dept.name)}`, departmentId: dept.id, reviewerId: senior.id, assignedById: assigner.id },
      });
    }
  }
  return { created, kept, notes };
}

// ---------------------------------------------------------------------------
// Calendar: HR, senior management, Marketing and IT commitments next week.
// Same rules as the app: a department meeting is created by that department's
// head for its members; a project meeting by its PM for its team; a personal
// one by its owner. Anything that would double-book someone is skipped.
// ---------------------------------------------------------------------------

interface DemoCommitment {
  key: string;
  category: "DEPARTMENT" | "PROJECT" | "PERSONAL";
  title: string;
  description: string;
  /** Department name or project code */
  scope?: string;
  organiser: "head" | "pm" | string;
  day: number; // 0 = next Monday
  start: string;
  end: string;
  location: string;
}

const COMMITMENTS: DemoCommitment[] = [
  { key: "hr-policy", category: "DEPARTMENT", scope: "Human Resources", organiser: "head", day: 1, start: "10:00", end: "11:00", title: "HR policy review: leave and overtime", description: "Agree the 2027 leave carry-forward and overtime approval policy.", location: "HR meeting room" },
  { key: "hr-payroll", category: "DEPARTMENT", scope: "Human Resources", organiser: "head", day: 3, start: "14:00", end: "15:00", title: "Payroll cut-off check", description: "Confirm approved timesheets and overtime before the payroll cut-off.", location: "HR meeting room" },
  { key: "exec-signoff", category: "PERSONAL", organiser: "SG-201", day: 0, start: "08:30", end: "09:15", title: "Department Heads' timesheet sign-off", description: "Review the Department Heads' weeks waiting in Time approvals.", location: "COO office" },
  { key: "exec-board", category: "PERSONAL", organiser: "SG-201", day: 2, start: "15:00", end: "16:30", title: "Board pack preparation", description: "Quarterly operations numbers.", location: "COO office" },
  { key: "camp-kickoff", category: "PROJECT", scope: "CAMP", organiser: "pm", day: 2, start: "11:00", end: "12:00", title: "PulseFit campaign kickoff", description: "Scope, channels and launch dates with the campaign team.", location: "Marketing studio" },
  { key: "it-patch", category: "DEPARTMENT", scope: "IT Operations", organiser: "head", day: 4, start: "15:00", end: "16:00", title: "Patch window planning", description: "January patch window and rollback plan.", location: "IT operations room" },
];

const colomboInstant = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`);

export async function ensureCalendar(apply: boolean, log: Log) {
  const result = { created: 0, kept: 0, skipped: 0 };
  const nextMonday = addDays(mondayOf(localDateTime(TIME_ZONE, new Date()).today), 7);
  for (const item of COMMITMENTS) {
    const id = `${ORG_PREFIX}cal-${item.key}`;
    if (await prisma.commitment.findUnique({ where: { id } })) {
      result.kept++;
      continue;
    }
    // Organiser and invitees, by the app's rules
    let organiserId: string | null = null;
    let invitees: string[] = [];
    let departmentId: string | null = null;
    let projectId: string | null = null;
    if (item.category === "DEPARTMENT") {
      const dept = await prisma.department.findUnique({ where: { name: item.scope! }, select: { id: true, headId: true, members: { where: { isActive: true }, select: { id: true } } } });
      organiserId = dept?.headId ?? null;
      departmentId = dept?.id ?? null;
      invitees = (dept?.members ?? []).map((m) => m.id).filter((m) => m !== organiserId);
    } else if (item.category === "PROJECT") {
      const project = await prisma.project.findUnique({ where: { code: item.scope! }, select: { id: true, managerId: true, assignments: { where: { employee: { isActive: true } }, select: { employeeId: true } } } });
      organiserId = project?.managerId ?? null;
      projectId = project?.id ?? null;
      invitees = (project?.assignments ?? []).map((a) => a.employeeId).filter((m) => m !== organiserId);
    } else {
      organiserId = (await prisma.employeeProfile.findUnique({ where: { employeeNo: item.organiser }, select: { id: true } }))?.id ?? null;
    }
    if (!organiserId) {
      if (apply) {
        result.skipped++;
        log(`skip commitment ${item.title}: organiser not found`);
      } else {
        result.created++;
        log(`would add commitment ${item.title} (after the organisation is added)`);
      }
      continue;
    }
    const date = addDays(nextMonday, item.day);
    const startsAt = colomboInstant(date, item.start);
    const endsAt = colomboInstant(date, item.end);
    const clash = await prisma.commitmentParticipant.findFirst({
      where: {
        employeeId: { in: [organiserId, ...invitees] },
        removedAt: null,
        status: { not: "DECLINED" },
        commitment: { status: "ACTIVE", startsAt: { lt: endsAt }, endsAt: { gt: startsAt }, OR: [{ allDay: false }, { reservesWholeDay: true }] },
      },
      select: { employee: { select: { fullName: true } } },
    });
    if (clash) {
      result.skipped++;
      log(`skip commitment ${item.title}: ${clash.employee.fullName} is already booked then`);
      continue;
    }
    result.created++;
    log(`${apply ? "add " : "would add"} ${item.category.toLowerCase()} commitment ${item.title} (${date} ${item.start}, ${invitees.length} invited)`);
    if (!apply) continue;
    const now = new Date();
    const type: CalendarNotificationType = "ASSIGNED";
    await prisma.$transaction([
      prisma.commitment.create({
        data: {
          id,
          category: item.category,
          title: item.title,
          description: item.description,
          location: item.location,
          startsAt,
          endsAt,
          localDate: new Date(`${date}T00:00:00.000Z`),
          projectId,
          departmentId,
          createdById: organiserId,
        },
      }),
      prisma.commitmentParticipant.createMany({
        data: [
          { id: `${id}-p-org`, commitmentId: id, employeeId: organiserId, status: "ACCEPTED", isOrganiser: true, respondedAt: now, addedById: organiserId },
          ...invitees.map((employeeId, n) => ({ id: `${id}-p${n}`, commitmentId: id, employeeId, status: "PENDING" as const, isOrganiser: false, addedById: organiserId! })),
        ],
      }),
      prisma.calendarNotification.createMany({
        data: invitees.map((recipientId, n) => ({
          recipientId,
          type,
          commitmentId: id,
          title: `New: ${item.title}`,
          body: `You were added to "${item.title}" on ${date} at ${item.start}.`,
          dedupeKey: `${ORG_PREFIX}cal-${item.key}-${n}`,
        })),
      }),
    ]);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Cleanup: only what this file added. Run after the scenario cleanup.
// ---------------------------------------------------------------------------

export async function cleanupOrganisation(apply: boolean, log: Log) {
  const demoPeople = await prisma.employeeProfile.findMany({ where: { id: { startsWith: ORG_PREFIX } }, select: { id: true, employeeNo: true, fullName: true, userId: true } });
  const links = await prisma.auditLog.findMany({ where: { action: HEAD_LINK_ACTION } });
  const counts = {
    commitments: await prisma.commitment.count({ where: { id: { startsWith: ORG_PREFIX } } }),
    seniorReviewers: await prisma.timesheetSeniorReviewer.count({ where: { id: { startsWith: ORG_PREFIX } } }),
    memberships: await prisma.projectAssignment.count({ where: { id: { startsWith: ORG_PREFIX } } }),
    projects: await prisma.project.count({ where: { id: { startsWith: ORG_PREFIX } } }),
    headLinks: links.length,
    people: demoPeople.length,
    departments: await prisma.department.count({ where: { id: { startsWith: ORG_PREFIX } } }),
  };
  log(apply ? "Removing demo organisation:" : "Would remove demo organisation:", counts);
  if (!apply) return { counts, kept: [] as string[] };

  const kept: string[] = [];
  await prisma.calendarNotification.deleteMany({ where: { dedupeKey: { startsWith: ORG_PREFIX } } });
  await prisma.commitment.deleteMany({ where: { id: { startsWith: ORG_PREFIX } } });
  await prisma.timesheetSeniorReviewer.deleteMany({ where: { id: { startsWith: ORG_PREFIX } } });
  await prisma.projectAssignment.deleteMany({ where: { id: { startsWith: ORG_PREFIX } } });
  for (const project of await prisma.project.findMany({ where: { id: { startsWith: ORG_PREFIX } }, select: { id: true, code: true } })) {
    try {
      await prisma.project.delete({ where: { id: project.id } });
    } catch {
      kept.push(`project ${project.code} (has time or meetings added in the app)`);
    }
  }
  for (const link of links) {
    const headId = (link.details as { headId?: string } | null)?.headId;
    await prisma.department.updateMany({ where: { id: link.entityId, headId }, data: { headId: null } });
    await prisma.auditLog.delete({ where: { id: link.id } });
  }
  for (const person of demoPeople) {
    try {
      await prisma.$transaction([
        prisma.department.updateMany({ where: { headId: person.id }, data: { headId: null } }),
        prisma.calendarNotification.deleteMany({ where: { recipientId: person.id } }),
        prisma.employeeProfile.delete({ where: { id: person.id } }),
        ...(person.userId ? [prisma.user.delete({ where: { id: person.userId } })] : []),
      ]);
    } catch {
      kept.push(`${person.employeeNo} ${person.fullName} (has records created in the app)`);
    }
  }
  for (const dept of await prisma.department.findMany({ where: { id: { startsWith: ORG_PREFIX } }, select: { id: true, name: true } })) {
    try {
      await prisma.department.delete({ where: { id: dept.id } });
    } catch {
      kept.push(`department ${dept.name} (still has members or projects)`);
    }
  }
  return { counts, kept };
}
