import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  ConnectorType,
  EmploymentType,
  PrismaClient,
  RequestStatus,
  SystemRole,
} from "../generated/prisma/client";
import {
  PROJECT_MANAGER_ROLE,
  type ProjectRole,
} from "../lib/config/project-roles";
import {
  BREAK_END,
  BREAK_START,
  TIME_ZONE,
  addDays,
  durationHours,
  fromMinutes,
  localDateTime,
  mondayOf,
  toMinutes,
  weekDates,
} from "../lib/timesheet/week";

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

// Safe to run many times: every row is found by a unique field first, then
// updated or left as it is, and nothing is ever deleted.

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
  // A designer, so the Head of Design has a timesheet to approve
  {
    employeeNo: "SG-013",
    fullName: "Ishara Gunawardena",
    jobTitle: "UI/UX Designer",
    department: "Design",
    systemRole: SystemRole.EMPLOYEE,
    email: "ishara.gunawardena@example.com",
  },
  // IT admin: approves or rejects project managers' connector requests (F6)
  {
    employeeNo: "SG-014",
    fullName: "Imran Hashim",
    jobTitle: "System Administrator",
    department: "IT Operations",
    systemRole: SystemRole.IT_ADMIN,
    email: "imran.hashim@example.com",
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

// Sample connector requests (F5/F6): a PM asks IT for read-only access to
// the project's Jira project or GitHub repository. Fixed ids, so running the
// seed again finds them. Times are hours before the seed runs.
const CONNECTOR_REQUESTS: {
  id: string;
  projectCode: string;
  connector: ConnectorType;
  target: string;
  reason: string;
  status: RequestStatus;
  hoursAgo: number;
  decided?: { hoursAgo: number; rejectionReason?: string };
}[] = [
  {
    id: "seed-connector-edu-jira",
    projectCode: "EDU",
    connector: ConnectorType.JIRA,
    target: "EDU",
    reason:
      "So the tickets the team moves in EDU can be added to their timesheets instead of being typed in by hand.",
    status: RequestStatus.APPROVED,
    hoursAgo: 24 * 9 + 3,
    decided: { hoursAgo: 24 * 9 },
  },
  {
    id: "seed-connector-edu-github-rejected",
    projectCode: "EDU",
    connector: ConnectorType.GITHUB,
    target: "surge-demo/edutrack-web",
    reason:
      "So the team's pull requests can be added to their timesheets instead of being typed in by hand.",
    status: RequestStatus.REJECTED,
    hoursAgo: 24 * 5 + 2,
    decided: {
      hoursAgo: 24 * 5,
      rejectionReason:
        "This repository belongs to the client. Ask Brightpath Academy to add Surge's GitHub app first, then request again.",
    },
  },
  {
    id: "seed-connector-edu-github",
    projectCode: "EDU",
    connector: ConnectorType.GITHUB,
    target: "surge-demo/edutrack-web",
    reason:
      "Brightpath Academy has added Surge's GitHub app now, so the team's pull requests can be added to their timesheets.",
    status: RequestStatus.PENDING,
    hoursAgo: 2,
  },
  {
    id: "seed-connector-fit-jira",
    projectCode: "FIT",
    connector: ConnectorType.JIRA,
    target: "FIT",
    reason:
      "So the team's worklogs on FIT tickets can be added to their timesheets without copying them across.",
    status: RequestStatus.PENDING,
    hoursAgo: 26,
  },
  {
    id: "seed-connector-fit-github",
    projectCode: "FIT",
    connector: ConnectorType.GITHUB,
    target: "surge-demo/fitpulse-app",
    reason:
      "So pull requests on the FitPulse app can be added to the team's timesheets.",
    status: RequestStatus.PENDING,
    hoursAgo: 50,
  },
];

/** The IT admin who decides the sample connector requests */
const CONNECTOR_REVIEWER_NO = "SG-014";

// Who IT switched Jira on for (Admin > Jira access). Only counts on projects
// whose Jira is approved, so FIT's people get Jira once IT approves FIT.
const JIRA_ACCESS: { projectCode: string; employeeNo: string }[] = [
  { projectCode: "EDU", employeeNo: "SG-006" },
  { projectCode: "EDU", employeeNo: "SG-007" },
  { projectCode: "FIT", employeeNo: "SG-009" },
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

// ---------------------------------------------------------------------------
// SAMPLE TIMESHEETS, counted back from the current week (weeksAgo 0 = this
// week), so the demo always looks current. Hours are per day, Mon to Fri.
// Each day starts at 09:00, rows follow one after another and skip the
// 12:30-13:30 break, so a full day is 7 h logged + 1 h paid break = 8 h.
// Each person's weeks are approved by the head of their department.
// Department Heads and HR submit their timesheets too, but nobody approves
// them, so their past weeks stay SUBMITTED.
// Time from Outlook or Jira always has a note (the app requires one).
// ---------------------------------------------------------------------------
type SampleRow = {
  title: string;
  hours: number[];
  note?: string;
  source?: "MANUAL" | "JIRA" | "OUTLOOK";
};
type SampleWeek = {
  weeksAgo: number;
  status: "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";
  /** The approver's note: why it was sent back, or a remark on approval */
  comment?: string;
  plan: SampleRow[];
  /** Extra entries at a set time, e.g. one that overlaps another */
  extras?: (Omit<SampleRow, "hours"> & {
    day: number;
    start: string;
    end: string;
  })[];
};

const SAMPLE_TIMESHEETS: Record<string, SampleWeek[]> = {
  // Sachini Rajapaksha, Software Engineer
  "SG-006": [
    {
      weeksAgo: 0,
      status: "DRAFT",
      plan: [
        { title: "EduTrack login page", hours: [3.5, 3.5, 3.5, 3.5, 3.5] },
        {
          title: "EDU-12 Password reset",
          hours: [3.5, 3.5, 0, 2, 0],
          note: "Reset link, expiry check and unit tests",
          source: "JIRA",
        },
      ],
      extras: [
        {
          // Overlaps the login page work on Wednesday morning
          day: 2,
          start: "10:00",
          end: "11:00",
          title: "FitPulse code review",
          note: "Reviewed the payments PR while tests ran",
        },
      ],
    },
    {
      // Never submitted, so it can still be edited and triggers the reminder
      weeksAgo: 1,
      status: "DRAFT",
      plan: [
        { title: "EduTrack course list UI", hours: [5, 4, 5, 4, 0] },
        { title: "FitPulse profile API", hours: [2, 3, 2, 3, 0] },
      ],
    },
    {
      weeksAgo: 2,
      status: "APPROVED",
      comment: "Wed half day, medical appointment.",
      plan: [
        { title: "EduTrack quiz page", hours: [5, 5, 3.5, 5, 5] },
        { title: "FitPulse payments API", hours: [2, 2, 0, 2, 2] },
      ],
    },
    {
      weeksAgo: 3,
      status: "APPROVED",
      plan: [
        { title: "EduTrack login redirect", hours: [7, 5, 7, 4, 5] },
        {
          title: "FitPulse sprint demo",
          hours: [0, 2, 0, 3, 2],
          note: "Demo of the profile screens to the client",
          source: "OUTLOOK",
        },
      ],
    },
    {
      weeksAgo: 4,
      status: "APPROVED",
      plan: [{ title: "EduTrack project set-up", hours: [7, 7, 7, 7, 7] }],
    },
  ],

  // Hiruni Senanayake, QA Engineer
  "SG-008": [
    {
      weeksAgo: 0,
      status: "DRAFT",
      plan: [
        { title: "EduTrack regression tests", hours: [4, 4, 4, 4, 4] },
        {
          title: "FIT-31 Booking bug",
          hours: [3, 3, 3, 3, 3],
          note: "Reproduced the double booking and wrote steps for the devs",
          source: "JIRA",
        },
      ],
    },
    {
      // Waiting for Ruwan to approve
      weeksAgo: 1,
      status: "SUBMITTED",
      plan: [
        { title: "EduTrack test cases", hours: [7, 4, 7, 4, 7] },
        { title: "FitPulse smoke tests", hours: [0, 3, 0, 3, 0] },
      ],
    },
    {
      // Sent back: can be fixed and submitted again
      weeksAgo: 2,
      status: "REJECTED",
      comment:
        "Please split Wednesday's testing between EduTrack and FitPulse.",
      plan: [{ title: "Testing", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 3,
      status: "APPROVED",
      plan: [
        { title: "EduTrack test plan", hours: [7, 7, 5, 7, 7] },
        {
          title: "QA sync",
          hours: [0, 0, 2, 0, 0],
          note: "Agreed test coverage targets with both PMs",
          source: "OUTLOOK",
        },
      ],
    },
    {
      weeksAgo: 4,
      status: "APPROVED",
      plan: [{ title: "Test environment set-up", hours: [7, 7, 7, 7, 3.5] }],
    },
  ],

  // Ishara Gunawardena, UI/UX Designer (approved by the Head of Design)
  "SG-013": [
    {
      weeksAgo: 0,
      status: "DRAFT",
      plan: [
        { title: "FitPulse onboarding screens", hours: [5, 5, 7, 5, 5] },
        {
          title: "Design review",
          hours: [2, 2, 0, 2, 0],
          note: "Walked Tharushi through the onboarding flow",
          source: "OUTLOOK",
        },
      ],
    },
    {
      // Waiting for Nadeesha to approve
      weeksAgo: 1,
      status: "SUBMITTED",
      plan: [{ title: "EduTrack dashboard mock-ups", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 2,
      status: "APPROVED",
      plan: [
        { title: "FitPulse style guide", hours: [7, 7, 4, 7, 7] },
        { title: "Usability test notes", hours: [0, 0, 3, 0, 0] },
      ],
    },
    {
      weeksAgo: 3,
      status: "APPROVED",
      comment: "Good detail in the notes, thanks.",
      plan: [
        {
          title: "EduTrack user interviews",
          hours: [4, 4, 4, 0, 0],
          note: "Five teachers, notes in the shared drive",
        },
        { title: "EduTrack wireframes", hours: [3, 3, 3, 7, 7] },
      ],
    },
    {
      weeksAgo: 4,
      status: "APPROVED",
      plan: [{ title: "Design system audit", hours: [7, 7, 7, 7, 7] }],
    },
  ],

  // Tharushi Silva, Project Manager (EduTrack)
  "SG-003": [
    {
      weeksAgo: 0,
      status: "DRAFT",
      plan: [
        {
          title: "Sprint 4 planning",
          hours: [2, 0, 0, 0, 0],
          note: "Planned sprint 4 with the EduTrack team",
          source: "OUTLOOK",
        },
        { title: "EduTrack backlog grooming", hours: [5, 7, 7, 7, 7] },
      ],
    },
    {
      // Waiting for Ruwan to approve
      weeksAgo: 1,
      status: "SUBMITTED",
      plan: [
        { title: "EduTrack client update", hours: [2, 0, 0, 0, 2] },
        { title: "EduTrack sprint 3 tracking", hours: [5, 7, 7, 7, 5] },
      ],
    },
    {
      weeksAgo: 2,
      status: "APPROVED",
      plan: [{ title: "EduTrack release plan", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 3,
      status: "APPROVED",
      plan: [{ title: "EduTrack risk review", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 4,
      status: "APPROVED",
      plan: [{ title: "EduTrack kick-off", hours: [7, 7, 7, 7, 7] }],
    },
  ],

  // Dinuka Abeysekara, Project Manager (FitPulse)
  "SG-004": [
    {
      weeksAgo: 0,
      status: "DRAFT",
      plan: [{ title: "FitPulse sprint tracking", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 1,
      status: "APPROVED",
      plan: [
        { title: "FitPulse roadmap", hours: [7, 5, 7, 7, 7] },
        {
          title: "Client call",
          hours: [0, 2, 0, 0, 0],
          note: "Agreed the payments go-live date with PulseFit",
          source: "OUTLOOK",
        },
      ],
    },
    {
      weeksAgo: 2,
      status: "APPROVED",
      plan: [{ title: "FitPulse budget review", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 3,
      status: "APPROVED",
      plan: [{ title: "FitPulse sprint 2 review", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 4,
      status: "APPROVED",
      plan: [{ title: "FitPulse hiring", hours: [7, 7, 7, 7, 7] }],
    },
  ],

  // Ruwan Perera, Head of Technology (submits, nobody approves)
  "SG-002": [
    {
      weeksAgo: 0,
      status: "DRAFT",
      plan: [
        { title: "Technology team 1:1s", hours: [3, 3, 3, 3, 3] },
        { title: "Timesheet approvals", hours: [1, 1, 1, 1, 1] },
        { title: "Hiring interviews", hours: [3, 3, 3, 3, 3] },
      ],
    },
    {
      weeksAgo: 1,
      status: "SUBMITTED",
      plan: [
        {
          title: "Leadership meeting",
          hours: [2, 0, 0, 0, 0],
          note: "Q1 hiring plan and budget",
          source: "OUTLOOK",
        },
        { title: "Architecture review", hours: [5, 7, 7, 7, 7] },
      ],
    },
    {
      weeksAgo: 2,
      status: "SUBMITTED",
      plan: [{ title: "Project assignments", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 3,
      status: "SUBMITTED",
      plan: [{ title: "Technology roadmap", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 4,
      status: "SUBMITTED",
      plan: [{ title: "Vendor reviews", hours: [7, 7, 7, 7, 7] }],
    },
  ],

  // Nadeesha Fernando, Head of Design (submits, nobody approves)
  "SG-005": [
    {
      weeksAgo: 0,
      status: "DRAFT",
      plan: [
        { title: "Design critiques", hours: [4, 4, 4, 4, 4] },
        { title: "Design system governance", hours: [3, 3, 3, 3, 3] },
      ],
    },
    {
      weeksAgo: 1,
      status: "SUBMITTED",
      plan: [
        { title: "FitPulse brand refresh", hours: [7, 5, 7, 7, 7] },
        {
          title: "Client presentation",
          hours: [0, 2, 0, 0, 0],
          note: "Presented the new FitPulse look to PulseFit",
          source: "OUTLOOK",
        },
      ],
    },
    {
      weeksAgo: 2,
      status: "SUBMITTED",
      plan: [{ title: "Design team planning", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 3,
      status: "SUBMITTED",
      plan: [{ title: "EduTrack design review", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 4,
      status: "SUBMITTED",
      plan: [{ title: "Design hiring", hours: [7, 7, 7, 7, 7] }],
    },
  ],

  // Dilini Wickramasinghe, HR Executive (submits, nobody approves)
  "SG-001": [
    {
      weeksAgo: 0,
      status: "DRAFT",
      plan: [
        { title: "New employee profiles", hours: [4, 4, 4, 4, 4] },
        { title: "Leave records", hours: [3, 3, 3, 3, 3] },
      ],
    },
    {
      weeksAgo: 1,
      status: "SUBMITTED",
      plan: [
        { title: "Onboarding new joiners", hours: [5, 7, 7, 7, 7] },
        {
          title: "HR policy briefing",
          hours: [2, 0, 0, 0, 0],
          note: "Explained the timesheet and leave policy to new joiners",
          source: "OUTLOOK",
        },
      ],
    },
    {
      weeksAgo: 2,
      status: "SUBMITTED",
      plan: [{ title: "Payroll preparation", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 3,
      status: "SUBMITTED",
      plan: [{ title: "Recruitment drive", hours: [7, 7, 7, 7, 7] }],
    },
    {
      weeksAgo: 4,
      status: "SUBMITTED",
      plan: [{ title: "Year-end appraisals", hours: [7, 7, 7, 7, 7] }],
    },
  ],
};

/** Turns a sample week into entries with start and end times */
function planEntries(weekStart: string, week: SampleWeek, today: string) {
  const breakStart = toMinutes(BREAK_START);
  const breakEnd = toMinutes(BREAK_END);
  const entries: {
    date: string;
    start: string;
    end: string;
    title: string;
    note: string;
    source: "MANUAL" | "JIRA" | "OUTLOOK";
  }[] = [];

  weekDates(weekStart).forEach((date, day) => {
    // This week: only days that have already finished
    if (date >= today) return;
    let start = 9 * 60;
    for (const row of week.plan) {
      let minutesLeft = Math.round((row.hours[day] ?? 0) * 60);
      while (minutesLeft > 0) {
        if (start >= breakStart && start < breakEnd) start = breakEnd;
        const end =
          start < breakStart
            ? Math.min(start + minutesLeft, breakStart)
            : start + minutesLeft;
        entries.push({
          date,
          start: fromMinutes(start),
          end: fromMinutes(end),
          title: row.title,
          note: row.note ?? "",
          source: row.source ?? "MANUAL",
        });
        minutesLeft -= end - start;
        start = end;
      }
    }
    for (const extra of week.extras ?? []) {
      if (extra.day !== day) continue;
      entries.push({
        date,
        start: extra.start,
        end: extra.end,
        title: extra.title,
        note: extra.note ?? "",
        source: extra.source ?? "MANUAL",
      });
    }
  });
  return entries;
}

/** "2026-12-14" -> the Date Prisma expects for a @db.Date column */
function toDbDate(date: string) {
  return new Date(`${date}T00:00:00Z`);
}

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

  // 6. Sample timesheets (unique by employee + week). A week that already
  //    exists is left as it is, and entries are only added to an empty
  //    week, so time added in the app is never touched.
  const { today } = localDateTime(TIME_ZONE, new Date());
  const thisMonday = mondayOf(today);
  let timesheetCount = 0;
  for (const [employeeNo, weeks] of Object.entries(SAMPLE_TIMESHEETS)) {
    const employee = EMPLOYEES.find((e) => e.employeeNo === employeeNo)!;
    // Approved (or sent back) by the head of their department. Heads and HR
    // have nobody above them, so their weeks are never approved.
    const approverNo = DEPARTMENT_HEADS[employee.department];
    const hasApprover = approverNo !== undefined && approverNo !== employeeNo;

    for (const week of weeks) {
      const weekStart = addDays(thisMonday, -7 * week.weeksAgo);
      const friday = addDays(weekStart, 4);
      const submitted = week.status !== "DRAFT";
      const decided = week.status === "APPROVED" || week.status === "REJECTED";
      if (decided && !hasApprover) {
        throw new Error(`${employeeNo} has nobody to approve their timesheet`);
      }
      const timesheet = await prisma.timesheet.upsert({
        where: {
          employeeId_weekStart: {
            employeeId: employeeIds[employeeNo],
            weekStart: toDbDate(weekStart),
          },
        },
        update: {},
        create: {
          employeeId: employeeIds[employeeNo],
          weekStart: toDbDate(weekStart),
          status: week.status,
          // Friday 17:30 and the next Monday 10:00, Sri Lanka time (UTC+5:30)
          submittedAt: submitted ? new Date(`${friday}T12:00:00Z`) : null,
          decidedById: decided ? employeeIds[approverNo!] : null,
          decidedAt: decided
            ? new Date(`${addDays(friday, 3)}T04:30:00Z`)
            : null,
          comment: week.comment ?? null,
        },
      });
      timesheetCount++;

      const existing = await prisma.timesheetEntry.count({
        where: { timesheetId: timesheet.id },
      });
      if (existing === 0) {
        await prisma.timesheetEntry.createMany({
          data: planEntries(weekStart, week, today).map((entry) => ({
            timesheetId: timesheet.id,
            date: toDbDate(entry.date),
            startTime: entry.start,
            endTime: entry.end,
            hours: durationHours(entry.start, entry.end),
            title: entry.title,
            description: entry.note,
            source: entry.source,
          })),
        });
      }
    }
  }

  // 7. Sample connector requests. Only added once: a request that is already
  //    there (even if it was approved or rejected in the app since) is left
  //    as it is, and a waiting one is skipped if the project already has a
  //    request for that tool waiting (only one can wait at a time).
  let connectorRequests = 0;
  const seededAt = Date.now();
  const hoursAgo = (hours: number) => new Date(seededAt - hours * 3_600_000);
  for (const sample of CONNECTOR_REQUESTS) {
    const exists = await prisma.connectorRequest.findUnique({
      where: { id: sample.id },
      select: { id: true },
    });
    if (exists) continue;

    const projectId = projectIds[sample.projectCode];
    if (sample.status === RequestStatus.PENDING) {
      const waiting = await prisma.connectorRequest.findFirst({
        where: {
          projectId,
          connector: sample.connector,
          status: RequestStatus.PENDING,
        },
        select: { id: true },
      });
      if (waiting) continue;
    }

    const project = PROJECTS.find((p) => p.code === sample.projectCode)!;
    const managerId = employeeIds[project.managerEmployeeNo];
    await prisma.connectorRequest.create({
      data: {
        id: sample.id,
        projectId,
        connector: sample.connector,
        target: sample.target,
        reason: sample.reason,
        status: sample.status,
        // A project request is for the PM who asked for it
        employeeId: managerId,
        requestedById: managerId,
        createdAt: hoursAgo(sample.hoursAgo),
        updatedAt: hoursAgo(sample.decided?.hoursAgo ?? sample.hoursAgo),
        decidedById: sample.decided ? employeeIds[CONNECTOR_REVIEWER_NO] : null,
        decidedAt: sample.decided ? hoursAgo(sample.decided.hoursAgo) : null,
        rejectionReason: sample.decided?.rejectionReason ?? null,
      },
    });
    connectorRequests++;
  }

  // 8. Who gets Jira (unique by project + employee + tool). Only added when
  //    missing. Switching someone off removes their row, so running the seed
  //    again switches these sample people back on.
  let jiraAccess = 0;
  for (const item of JIRA_ACCESS) {
    const projectId = projectIds[item.projectCode];
    const employeeId = employeeIds[item.employeeNo];
    const exists = await prisma.connectorAccess.findUnique({
      where: {
        projectId_employeeId_connector: {
          projectId,
          employeeId,
          connector: ConnectorType.JIRA,
        },
      },
      select: { id: true },
    });
    if (exists) continue;

    await prisma.connectorAccess.create({
      data: {
        projectId,
        employeeId,
        connector: ConnectorType.JIRA,
        grantedById: employeeIds[CONNECTOR_REVIEWER_NO],
      },
    });
    jiraAccess++;
  }

  console.log(
    `Seed complete: ${DEPARTMENTS.length} departments, ${EMPLOYEES.length} employee profiles, ${PROJECTS.length} projects, ${teamMembers} new team members, ${timesheetCount} sample timesheets, ${connectorRequests} new connector requests, ${jiraAccess} new Jira access switches.`,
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
