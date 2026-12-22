import type { ReactNode } from "react";
import type { NavIconName } from "@/lib/navigation";

// Line icons from docs/design/app-layout-employee.html,
// docs/design/f2-employees, docs/design/f3-f4-project-teams and
// docs/design/f5-f6-connectors. All
// decorative: the text next to them carries the meaning, so they are
// aria-hidden.

function Svg({
  size = 18,
  strokeWidth = 1.8,
  children,
}: {
  size?: number;
  strokeWidth?: number;
  children: ReactNode;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="flex-none"
    >
      {children}
    </svg>
  );
}

const NAV_ICON_PATHS: Record<NavIconName, ReactNode> = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  timesheet: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  projects: (
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  ),
  insights: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M21.5 20a6.5 6.5 0 0 0-4-6" />
    </>
  ),
  approvals: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.5l2.5 2.5L16 9.5" />
    </>
  ),
  requests: (
    <>
      <path d="M3 13l3-8h12l3 8v6H3z" />
      <path d="M3 13h5l1 2h6l1-2h5" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V14M12 17h.01" />
    </>
  ),
};

export function NavIcon({ name }: { name: NavIconName }) {
  return <Svg>{NAV_ICON_PATHS[name]}</Svg>;
}

export function ChevronUpIcon() {
  return (
    <Svg size={16}>
      <path d="M7 15l5-5 5 5" />
    </Svg>
  );
}

export function MenuIcon() {
  return (
    <Svg size={20}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </Svg>
  );
}

export function CloseIcon() {
  return (
    <Svg size={20}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  );
}

export function ProfileIcon() {
  return (
    <Svg>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" />
    </Svg>
  );
}

export function SignOutIcon() {
  return (
    <Svg>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
    </Svg>
  );
}

interface SizedIconProps {
  size?: number;
}

export function PlusIcon({ size = 17 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

export function SearchIcon({ size = 17 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-4-4" />
    </Svg>
  );
}

export function ChevronDownIcon({ size = 16 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <path d="M6 9l6 6 6-6" />
    </Svg>
  );
}

export function ChevronRightIcon({ size = 16 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <path d="M9 6l6 6-6 6" />
    </Svg>
  );
}

/** Circle with an "i", for errors and warnings */
export function InfoIcon({ size = 18 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </Svg>
  );
}

/** Crossed-out circle: deactivated */
export function BlockedIcon({ size = 16 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="M5.6 5.6l12.8 12.8" />
    </Svg>
  );
}

/** Clock with a back arrow: a change in the history */
export function HistoryIcon({ size = 15 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5M12 7v5l3 2" />
    </Svg>
  );
}

export function CheckIcon({ size = 18 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.5l2.5 2.5L16 9.5" />
    </Svg>
  );
}

/** The calendar outline at any size, e.g. hours that came from the calendar */
export function CalendarIcon({ size = 18 }: SizedIconProps) {
  return <Svg size={size}>{NAV_ICON_PATHS.calendar}</Svg>;
}

/** A pencil: hours the person entered or changed themselves */
export function PencilIcon({ size = 14 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1zM14.5 6.5l3 3" />
    </Svg>
  );
}

/** The "people" outline at any size, e.g. the unassigned-people callout */
export function PeopleIcon({ size = 19 }: SizedIconProps) {
  return <Svg size={size}>{NAV_ICON_PATHS.people}</Svg>;
}

/** A plain tick, e.g. "Everyone has a role", "Saved" and checked boxes */
export function TickIcon({
  size = 14,
  strokeWidth = 1.8,
}: SizedIconProps & { strokeWidth?: number }) {
  return (
    <Svg size={size} strokeWidth={strokeWidth}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Svg>
  );
}

/** An arrow turning back: something was undone, e.g. a recalled week */
export function UndoIcon({
  size = 14,
  strokeWidth = 1.8,
}: SizedIconProps & { strokeWidth?: number }) {
  return (
    <Svg size={size} strokeWidth={strokeWidth}>
      {/* The same length as the tick, so both can be drawn the same way */}
      <path pathLength={20} d="M9 5L4.5 9.5 9 14M4.5 9.5H14a5 5 0 010 10h-3" />
    </Svg>
  );
}

/** Two overlapping squares: copy something */
export function CopyIcon({ size = 16 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2" />
    </Svg>
  );
}

/** Padlock: a role that can't be changed, or a week that is read only */
export function LockIcon({ size = 14 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </Svg>
  );
}

/** Box with an arrow: the link opens another site in a new tab */
export function ExternalLinkIcon({ size = 15 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </Svg>
  );
}

export function ArrowRightIcon({ size = 16 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </Svg>
  );
}

/** An "x" at any size, e.g. "Remove" and a dialog's close button */
export function CrossIcon({ size = 15 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  );
}

/** Shield with a tick: read-only access, and an approved connection */
export function ShieldIcon({ size = 14 }: SizedIconProps) {
  return (
    <Svg size={size}>
      <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" />
      <path d="M9 12l2 2 4-4" />
    </Svg>
  );
}

/** A clock: waiting for someone */
export function ClockIcon({ size = 14 }: SizedIconProps) {
  return <Svg size={size}>{NAV_ICON_PATHS.timesheet}</Svg>;
}

/** Jira (a diamond) and GitHub (a branch), as simple line icons */
export function ConnectorIcon({
  connector,
  size = 21,
}: SizedIconProps & { connector: "JIRA" | "GITHUB" }) {
  return (
    <Svg size={size}>
      {connector === "JIRA" ? (
        <>
          <path d="M12 3l9 9-9 9-9-9z" />
          <path d="M12 9l3 3-3 3-3-3z" />
        </>
      ) : (
        <>
          <circle cx="6" cy="6" r="2.5" />
          <circle cx="6" cy="18" r="2.5" />
          <circle cx="18" cy="8" r="2.5" />
          <path d="M6 8.5v7M18 10.5c0 4-6 3-10.5 6" />
        </>
      )}
    </Svg>
  );
}
