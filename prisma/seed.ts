import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  EmploymentType,
  PrismaClient,
  SystemRole,
} from "../generated/prisma/client";
import {
  PROJECT_MANAGER_ROLE,
  type ProjectRole,
} from "../lib/config/project-roles";

// ---------------------------------------------------------------------------
// LOGIN EMAILS
// The three people below will sign in with Microsoft. Replace these
// placeholders with their real Microsoft account emails (lowercase), then
// run `npx prisma db seed` again: the existing profiles are updated in place.
// ---------------------------------------------------------------------------
const LOGIN_EMAILS = {
  hr: "hr.login@example.com",
  departmentHead: "depthead.login@example.com",
  projectManager: "pm.login@example.com",
} as const;

// Safe to run many times: every write is an upsert on a unique field, and
// nothing is ever deleted.

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

const DEPARTMENTS = [
  "Technology",
  "Design",
  "Human Resources",
  "IT Operations",
] as const;

type DepartmentName = (typeof DEPARTMENTS)[number];

const EMPLOYEES: {
  employeeNo: string;
  fullName: string;
  jobTitle: string;
  department: DepartmentName;
  systemRole: SystemRole;
  email: string;
}[] = [
  {
    employeeNo: "SG-001",
    fullName: "Dilini Wickramasinghe",
    jobTitle: "HR Executive",
    department: "Human Resources",
    systemRole: SystemRole.HR,
    email: LOGIN_EMAILS.hr,
  },
  {
    employeeNo: "SG-002",
    fullName: "Ruwan Perera",
    jobTitle: "Head of Technology",
    department: "Technology",
    systemRole: SystemRole.DEPARTMENT_HEAD,
    email: LOGIN_EMAILS.departmentHead,
  },
  {
    employeeNo: "SG-003",
    fullName: "Tharushi Silva",
    jobTitle: "Project Manager",
    department: "Technology",
    systemRole: SystemRole.PROJECT_MANAGER,
    email: LOGIN_EMAILS.projectManager,
  },
  {
    employeeNo: "SG-004",
    fullName: "Dinuka Abeysekara",
    jobTitle: "Project Manager",
    department: "Technology",
    systemRole: SystemRole.PROJECT_MANAGER,
    email: "dinuka.abeysekara@example.com",
  },
  {
    employeeNo: "SG-005",
    fullName: "Nadeesha Fernando",
    jobTitle: "Head of Design",
    department: "Design",
    systemRole: SystemRole.DEPARTMENT_HEAD,
    email: "nadeesha.fernando@example.com",
  },
  // Technology team members (sample people for the project teams)
  {
    employeeNo: "SG-006",
    fullName: "Sachini Rajapaksha",
    jobTitle: "Software Engineer",
    department: "Technology",
    systemRole: SystemRole.EMPLOYEE,
    email: "sachini.rajapaksha@example.com",
  },
  {
    employeeNo: "SG-007",
    fullName: "Kavindu Jayasuriya",
    jobTitle: "Software Engineer",
    department: "Technology",
    systemRole: SystemRole.EMPLOYEE,
    email: "kavindu.jayasuriya@example.com",
  },
  {
    employeeNo: "SG-008",
    fullName: "Hiruni Senanayake",
    jobTitle: "QA Engineer",
    department: "Technology",
    systemRole: SystemRole.EMPLOYEE,
    email: "hiruni.senanayake@example.com",
  },
  {
    employeeNo: "SG-009",
    fullName: "Pasan Wijesinghe",
    jobTitle: "Software Engineer",
    department: "Technology",
    systemRole: SystemRole.EMPLOYEE,
    email: "pasan.wijesinghe@example.com",
  },
  {
    employeeNo: "SG-010",
    fullName: "Nimesha Perera",
    jobTitle: "QA Engineer",
    department: "Technology",
    systemRole: SystemRole.EMPLOYEE,
    email: "nimesha.perera@example.com",
  },
  // Not on any project, so the Department Head's Projects page lists them
  {
    employeeNo: "SG-011",
    fullName: "Imesh Fernando",
    jobTitle: "Software Engineer",
    department: "Technology",
    systemRole: SystemRole.EMPLOYEE,
    email: "imesh.fernando@example.com",
  },
  {
    employeeNo: "SG-012",
    fullName: "Ravindu Silva",
    jobTitle: "DevOps Engineer",
    department: "Technology",
    systemRole: SystemRole.EMPLOYEE,
    email: "ravindu.silva@example.com",
  },
];

// Department -> employeeNo of its head. Human Resources and IT Operations have no head.
const DEPARTMENT_HEADS: Partial<Record<DepartmentName, string>> = {
  Technology: "SG-002",
  Design: "SG-005",
};

const PROJECTS: {
  code: string;
  name: string;
  clientName: string;
  department: DepartmentName;
  managerEmployeeNo: string;
  jiraProjectKey: string;
}[] = [
  {
    code: "EDU",
    name: "EduTrack Learning Portal",
    clientName: "Brightpath Academy",
    department: "Technology",
    managerEmployeeNo: "SG-003",
    jiraProjectKey: "EDU",
  },
  {
    code: "FIT",
    name: "FitPulse Member App",
    clientName: "PulseFit Gyms",
    department: "Technology",
    managerEmployeeNo: "SG-004",
    jiraProjectKey: "FIT",
  },
];

// Project code -> its sample team members (besides the PM, who is always on
// the team as "Project Manager"). A null role shows as "Role not set".
const TEAMS: Record<
  string,
  {
    employeeNo: string;
    projectRole: Exclude<ProjectRole, "Project Manager"> | null;
  }[]
> = {
  EDU: [
    { employeeNo: "SG-006", projectRole: "Frontend Developer" },
    { employeeNo: "SG-007", projectRole: "Backend Developer" },
    { employeeNo: "SG-008", projectRole: null },
  ],
  FIT: [
    { employeeNo: "SG-009", projectRole: "Full-stack Developer" },
    { employeeNo: "SG-010", projectRole: "QA Engineer" },
  ],
};

async function main() {
  // 1. Departments (unique by name)
  const departmentIds = {} as Record<DepartmentName, string>;
  for (const name of DEPARTMENTS) {
    const department = await prisma.department.upsert({
      where: { name },
      update: {},
      create: { name },
    });
    departmentIds[name] = department.id;
  }

  // 2. Employee profiles (unique by employeeNo, so a replaced login email
  //    updates the same person instead of creating a second one)
  const employeeIds: Record<string, string> = {};
  for (const employee of EMPLOYEES) {
    const data = {
      fullName: employee.fullName,
      email: employee.email.toLowerCase(),
      jobTitle: employee.jobTitle,
      systemRole: employee.systemRole,
      departmentId: departmentIds[employee.department],
    };
    const profile = await prisma.employeeProfile.upsert({
      where: { employeeNo: employee.employeeNo },
      update: data,
      // Seeded employees start Full-time and active. Set on create only, so
      // running the seed again never reactivates someone HR has deactivated.
      create: {
        employeeNo: employee.employeeNo,
        ...data,
        employmentType: EmploymentType.FULL_TIME,
        isActive: true,
      },
    });
    employeeIds[employee.employeeNo] = profile.id;
  }

  // 3. Department heads
  for (const [department, employeeNo] of Object.entries(DEPARTMENT_HEADS)) {
    await prisma.department.update({
      where: { name: department },
      data: { headId: employeeIds[employeeNo] },
    });
  }

  // 4. Projects (unique by code)
  const projectIds: Record<string, string> = {};
  for (const project of PROJECTS) {
    const data = {
      name: project.name,
      clientName: project.clientName,
      departmentId: departmentIds[project.department],
      managerId: employeeIds[project.managerEmployeeNo],
      jiraProjectKey: project.jiraProjectKey,
    };
    const saved = await prisma.project.upsert({
      where: { code: project.code },
      update: data,
      create: { code: project.code, ...data },
    });
    projectIds[project.code] = saved.id;
  }

  // 5. Project teams (unique by project + employee)
  let teamMembers = 0;
  for (const project of PROJECTS) {
    const projectId = projectIds[project.code];
    const managerId = employeeIds[project.managerEmployeeNo];
    // Added by the head of the project's department (or the PM if none)
    const headNo = DEPARTMENT_HEADS[project.department];
    const assignedById = headNo ? employeeIds[headNo] : managerId;
    const now = new Date();

    // The PM is always on their own team, as "Project Manager"
    await prisma.projectAssignment.upsert({
      where: { projectId_employeeId: { projectId, employeeId: managerId } },
      update: { projectRole: PROJECT_MANAGER_ROLE },
      create: {
        projectId,
        employeeId: managerId,
        assignedById,
        projectRole: PROJECT_MANAGER_ROLE,
        roleSetAt: now,
      },
    });

    // Sample members only while the team is still empty, so running the
    // seed again never re-adds someone the Department Head removed or
    // undoes a role the PM changed.
    const others = await prisma.projectAssignment.count({
      where: { projectId, employeeId: { not: managerId } },
    });
    if (others > 0) continue;

    const created = await prisma.projectAssignment.createMany({
      data: (TEAMS[project.code] ?? []).map((member) => ({
        projectId,
        employeeId: employeeIds[member.employeeNo],
        assignedById,
        projectRole: member.projectRole,
        roleSetAt: member.projectRole ? now : null,
      })),
      skipDuplicates: true,
    });
    teamMembers += created.count;
  }

  console.log(
    `Seed complete: ${DEPARTMENTS.length} departments, ${EMPLOYEES.length} employee profiles, ${PROJECTS.length} projects, ${teamMembers} new team members.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
