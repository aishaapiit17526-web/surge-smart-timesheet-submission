import Link from "next/link";
import { BUTTON_STYLES } from "@/components/ui/button";
import { getCompanyJiraAccount, isJiraConfigured } from "@/lib/connectors/jira";
import { disconnectCompanyJira } from "./company-jira-actions";

/** Messages after coming back from Atlassian (?jira=...) */
const JIRA_MESSAGES: Record<string, { text: string; good: boolean }> = {
  connected: { text: "The company Jira is connected.", good: true },
  cancelled: { text: "Jira wasn't connected: you cancelled.", good: false },
  "not-configured": {
    text: "Jira isn't set up for this app yet: JIRA_CLIENT_ID, JIRA_CLIENT_SECRET and TOKEN_ENCRYPTION_KEY are missing.",
    good: false,
  },
  "no-site": {
    text: "No Jira site was chosen. Try again and pick the company's site.",
    good: false,
  },
  failed: {
    text: "Jira couldn't be connected. Please try again.",
    good: false,
  },
};

function formatDate(date: Date): string {
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo",
  });
}

/**
 * "Company Jira" card at the top of Admin > Connector requests. IT connects
 * the company's Jira account once; approved projects' team members then get
 * their own Jira issues as suggestions on My timesheet.
 */
export async function CompanyJira({ result }: { result?: string }) {
  const account = await getCompanyJiraAccount();
  const configured = isJiraConfigured();
  const message = result ? JIRA_MESSAGES[result] : undefined;

  return (
    <>
      {message && (
        <p
          role="status"
          className={`glass m-0 rounded-[16px] border-l-4 px-5 py-3 text-sm ${
            message.good ? "border-ink text-ink" : "border-brand text-body"
          }`}
        >
          {message.text}
        </p>
      )}

      <section
        aria-labelledby="company-jira-heading"
        className="glass flex flex-wrap items-center gap-4 rounded-[22px] px-6 py-[22px]"
      >
        <div className="flex min-w-[220px] flex-1 flex-col gap-1">
          <h2
            id="company-jira-heading"
            className="font-heading text-ink m-0 text-lg font-semibold"
          >
            Company Jira
          </h2>
          <p className="text-sub m-0 text-sm">
            {account
              ? `Connected as ${account.externalName ?? "the company Jira account"} by ${account.employee.fullName} on ${formatDate(account.connectedAt)}. The people IT switches on (Choose who gets Jira) see their own Jira issues on My timesheet.`
              : configured
                ? "Not connected. Connect the company's Jira account once, so team members of approved projects get their Jira issues on My timesheet."
                : "Jira isn't set up for this app yet (see .env.example)."}
          </p>
        </div>

        <Link href="/admin/jira-access" className={BUTTON_STYLES.secondary}>
          Choose who gets Jira
        </Link>
        {account ? (
          <form action={disconnectCompanyJira}>
            <button type="submit" className={BUTTON_STYLES.secondary}>
              Disconnect
            </button>
          </form>
        ) : (
          configured && (
            // A plain link: it goes to a route handler, which sends the
            // browser on to Atlassian
            <a
              href="/api/connectors/jira/connect"
              className={BUTTON_STYLES.primary}
            >
              Connect company Jira
            </a>
          )
        )}
      </section>
    </>
  );
}
