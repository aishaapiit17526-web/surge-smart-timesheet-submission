/** A project's Jira key (e.g. "EDU") as a small grey tag */
export function JiraKey({
  value,
  size = "sm",
}: {
  value: string;
  /** "sm" on project cards, "md" in the project details */
  size?: "sm" | "md";
}) {
  return (
    <span
      className={`bg-chip text-ink rounded-md px-2 py-0.5 font-mono ${size === "sm" ? "text-xs" : "text-[13px]"}`}
    >
      {value}
    </span>
  );
}
