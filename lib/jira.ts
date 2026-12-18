/**
 * The project's Jira board, built from JIRA_BASE_URL (e.g.
 * https://your-site.atlassian.net) and the project's Jira key:
 * <JIRA_BASE_URL>/jira/software/projects/<KEY>/boards
 *
 * Returns null when either is missing, or the base isn't an http(s) address,
 * so the page shows the key without a link. Server only: JIRA_BASE_URL is
 * read at request time.
 */
export function buildJiraBoardUrl(
  jiraKey: string | null | undefined,
  baseUrl: string | undefined = process.env.JIRA_BASE_URL,
): string | null {
  const key = jiraKey?.trim();
  const base = baseUrl?.trim().replace(/\/+$/, "");
  if (!key || !base) return null;

  try {
    const { protocol } = new URL(base);
    if (protocol !== "https:" && protocol !== "http:") return null;
  } catch {
    return null;
  }

  return `${base}/jira/software/projects/${encodeURIComponent(key)}/boards`;
}
