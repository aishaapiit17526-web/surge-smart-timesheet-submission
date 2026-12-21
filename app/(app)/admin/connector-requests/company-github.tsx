import { BUTTON_STYLES } from "@/components/ui/button";
import {
  getCompanyGitHubAccount,
  isGitHubConfigured,
} from "@/lib/connectors/github";
import {
  disconnectCompanyGitHub,
  findCompanyGitHub,
} from "./company-github-actions";

/** Messages after coming back from GitHub (?github=...) */
const GITHUB_MESSAGES: Record<string, { text: string; good: boolean }> = {
  connected: { text: "The company GitHub is connected.", good: true },
  updated: { text: "The GitHub App's repositories were updated on GitHub.", good: true },
  cancelled: { text: "GitHub wasn't connected: the app wasn't installed.", good: false },
  "not-configured": {
    text: "GitHub isn't set up for this app yet: GITHUB_APP_ID, GITHUB_APP_SLUG and GITHUB_APP_PRIVATE_KEY_BASE64 are missing.",
    good: false,
  },
  failed: { text: "GitHub couldn't be connected. Please try again.", good: false },
  "not-installed": {
    text: "The GitHub App isn't installed yet. Choose Connect company GitHub and install it on the company organisation.",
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
 * "Company GitHub" card on Admin > Connector requests. IT installs the
 * company's GitHub App once; on approved projects, people then get their own
 * commits suggested as notes when they fill in their hours.
 */
export async function CompanyGitHub({ result }: { result?: string }) {
  const account = await getCompanyGitHubAccount();
  const configured = isGitHubConfigured();
  const message = result ? GITHUB_MESSAGES[result] : undefined;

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
        aria-labelledby="company-github-heading"
        className="glass flex flex-wrap items-center gap-4 rounded-[22px] px-6 py-[22px]"
      >
        <div className="flex min-w-[220px] flex-1 flex-col gap-1">
          <h2
            id="company-github-heading"
            className="font-heading text-ink m-0 text-lg font-semibold"
          >
            Company GitHub
          </h2>
          <p className="text-sub m-0 text-sm">
            {account
              ? `Connected to ${account.externalName ?? "the company organisation"} by ${account.employee.fullName} on ${formatDate(account.connectedAt)}. On approved projects, people's own commits are suggested as notes on My timesheet.`
              : configured
                ? "Not connected. Install the company's GitHub App once, so people's commits are suggested as notes when they fill in their hours."
                : "GitHub isn't set up for this app yet (see .env.example)."}
          </p>
        </div>

        {account ? (
          <form action={disconnectCompanyGitHub}>
            <button type="submit" className={BUTTON_STYLES.secondary}>
              Disconnect
            </button>
          </form>
        ) : (
          configured && (
            <>
              {/* Installed straight on GitHub: pick that installation up */}
              <form action={findCompanyGitHub}>
                <button type="submit" className={BUTTON_STYLES.secondary}>
                  Already installed? Finish connecting
                </button>
              </form>
              <a
                href="/api/connectors/github/connect"
                className={BUTTON_STYLES.primary}
              >
                Connect company GitHub
              </a>
            </>
          )
        )}
      </section>
    </>
  );
}
