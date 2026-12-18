import type { Metadata } from "next";
import Image from "next/image";
import { Suspense } from "react";
import { instrumentSans, interTight } from "@/lib/fonts";
import { MicrosoftSignInButton } from "./microsoft-sign-in-button";
import { SignInChart } from "./sign-in-chart";
import styles from "./sign-in.module.css";

// Placeholder contact addresses: replace with the real HR and IT mailboxes.
const HR_CONTACT_EMAIL = "hr@example.com";
const IT_CONTACT_EMAIL = "it@example.com";

// The root layout's title template adds " · Surge Smart Timesheet"
export const metadata: Metadata = {
  title: "Sign in",
};

// Messages for known ?error= codes; anything else gets the general message.
// Better Auth sends codes in capitals (NOT_ENROLLED), so they're lowercased first.
const ERROR_MESSAGES: Record<string, string> = {
  not_enrolled:
    "Your Microsoft account isn't set up in Surge Smart Timesheet yet. Contact HR to be added.",
  session_expired: "Your session has ended. Please sign in again.",
  deactivated: "Your account has been deactivated. Contact HR.",
};
const DEFAULT_ERROR_MESSAGE =
  "We couldn't sign you in. If you're new, ask HR to add you before you sign in.";

export default function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  return (
    <main
      className={`${styles.page} ${interTight.variable} ${instrumentSans.variable}`}
    >
      <div className={styles.glow} aria-hidden="true" />
      <SignInChart />

      <Image
        className={`${styles.logo} ${styles.rise}`}
        src="/brand/surge-logo-white.svg"
        alt="Surge"
        width={300}
        height={92}
        preload
      />

      <a
        className={`${styles.contact} ${styles.glass} ${styles.pill} ${styles.lift}`}
        href={`mailto:${IT_CONTACT_EMAIL}`}
      >
        Contact IT
      </a>

      <section
        className={`${styles.card} ${styles.glass} ${styles.rise}`}
        style={{ animationDelay: "0.3s" }}
        aria-labelledby="sign-in-title"
      >
        <div className={styles.cardHeader}>
          <h1 id="sign-in-title" className={styles.title}>
            Sign in
          </h1>
          <p className={styles.subtitle}>Sign in using your Surge account.</p>
        </div>

        <Suspense fallback={null}>
          <SignInError searchParams={searchParams} />
        </Suspense>

        <MicrosoftSignInButton />

        <p className={styles.enrol}>
          Not enrolled yet? <a href={`mailto:${HR_CONTACT_EMAIL}`}>Contact HR</a>.
        </p>
      </section>

      <div className={styles.hero}>
        <h2
          className={`${styles.headline} ${styles.rise}`}
          style={{ animationDelay: "0.2s" }}
        >
          Your work,
          <br />
          <span className={styles.headlineLight}>all in one place.</span>
        </h2>
        <p
          className={`${styles.tagline} ${styles.rise}`}
          style={{ animationDelay: "0.35s" }}
        >
          Everything you need to plan, track and approve work at Surge, behind
          one sign-in.
        </p>
      </div>

      <p className={styles.footer}>Surge Smart Timesheet · Internal use only</p>
    </main>
  );
}

// Reads ?error= inside a Suspense boundary, so the rest of the page can
// still be prerendered (Cache Components).
async function SignInError({
  searchParams,
}: {
  searchParams: PageProps<"/sign-in">["searchParams"];
}) {
  const { error } = await searchParams;
  const code = Array.isArray(error) ? error[0] : error;
  if (!code) return null;

  return (
    <p className={styles.alert} role="alert">
      {ERROR_MESSAGES[code.toLowerCase()] ?? DEFAULT_ERROR_MESSAGE}
    </p>
  );
}
