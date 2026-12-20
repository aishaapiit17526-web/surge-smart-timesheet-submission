import type {
  JiraSuggestion,
  JiraSuggestionsResult,
} from "@/lib/connectors/jira-shared";

/**
 * "From Jira": the person's Jira issues updated this week, read through the
 * company Jira connection IT made. "Use" fills in the
 * Add to time report form with the issue; they still choose the times and
 * write a note (time from a connected tool always needs one).
 */
export function JiraSuggestions({
  result,
  onUse,
}: {
  result: JiraSuggestionsResult;
  onUse: (issue: JiraSuggestion) => void;
}) {
  // The Jira app isn't set up in .env: show nothing
  if (result.status === "off") return null;

  return (
    <section
      aria-labelledby="jira-suggestions-heading"
      className="glass flex flex-col gap-3 self-start rounded-[22px] px-5 py-5"
    >
      <h2
        id="jira-suggestions-heading"
        className="font-heading text-ink m-0 text-base font-semibold"
      >
        From Jira
      </h2>

      {result.status === "no-connectors" && (
        <p className="text-sub m-0 text-sm">
          No connectors yet. Your project manager can ask IT to connect Jira for
          your project.
        </p>
      )}
      {result.status === "not-connected" && (
        <p className="text-sub m-0 text-sm">
          Jira is approved for {result.projectKeys.join(", ")}. Waiting for IT
          to connect it.
        </p>
      )}
      {result.status === "no-jira-user" && (
        <p className="text-sub m-0 text-sm">
          No Jira user was found for your work email. Ask IT.
        </p>
      )}
      {result.status === "reconnect" && (
        <p className="text-sub m-0 text-sm">
          The Jira connection has expired. IT needs to connect it again.
        </p>
      )}
      {result.status === "error" && (
        <p className="text-sub m-0 text-sm">
          Jira couldn&apos;t be reached just now. Try again later.
        </p>
      )}
      {result.status === "ok" && result.issues.length === 0 && (
        <p className="text-sub m-0 text-sm">
          No issues assigned to you were updated this week.
        </p>
      )}

      {result.status === "ok" && result.issues.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {result.issues.map((issue) => (
            <li
              key={issue.key}
              className="border-row-line flex items-start gap-2 border-t pt-2 first:border-t-0 first:pt-0"
            >
              <div className="flex min-w-0 flex-1 flex-col text-sm">
                <span className="text-ink font-semibold">
                  {issue.url ? (
                    <a
                      href={issue.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-link"
                    >
                      {issue.key}
                    </a>
                  ) : (
                    issue.key
                  )}
                </span>
                <span className="text-body truncate">{issue.summary}</span>
                {issue.status && (
                  <span className="text-sub text-xs">{issue.status}</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => onUse(issue)}
                className="focus-ring bg-ink text-background flex-none rounded-full px-3 py-1.5 text-xs font-semibold"
              >
                Use
                <span className="sr-only">: {issue.key}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
