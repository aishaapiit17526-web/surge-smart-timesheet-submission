"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";
import styles from "./sign-in.module.css";

export function MicrosoftSignInButton() {
  const router = useRouter();
  const [redirecting, setRedirecting] = useState(false);
  // Blocks a second click that lands before React re-renders the disabled button.
  const inFlight = useRef(false);

  // Coming back with the browser's Back button can restore this page from
  // the cache with the button still disabled, so reset it.
  useEffect(() => {
    function handlePageShow(event: PageTransitionEvent) {
      if (event.persisted) {
        inFlight.current = false;
        setRedirecting(false);
      }
    }
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  async function handleClick() {
    if (inFlight.current) return;
    inFlight.current = true;
    setRedirecting(true);

    let errorCode: string | undefined;
    try {
      const { error } = await authClient.signIn.social({
        provider: "microsoft",
        callbackURL: "/dashboard",
        errorCallbackURL: "/sign-in",
      });
      if (error) errorCode = error.code ?? "sign_in_failed";
    } catch {
      errorCode = "sign_in_failed";
    }

    // On success the browser is already on its way to Microsoft.
    if (errorCode) {
      inFlight.current = false;
      setRedirecting(false);
      router.replace(`/sign-in?error=${encodeURIComponent(errorCode)}`);
    }
  }

  return (
    <>
      <button
        type="button"
        className={`${styles.button} ${styles.lift}`}
        onClick={handleClick}
        disabled={redirecting}
        aria-busy={redirecting}
      >
        {redirecting ? (
          <span className={styles.spinner} aria-hidden="true" />
        ) : (
          <MicrosoftLogo />
        )}
        {redirecting ? "Redirecting to Microsoft…" : "Sign in with Microsoft"}
      </button>
      <span className={styles.srOnly} role="status">
        {redirecting ? "Redirecting to Microsoft" : ""}
      </span>
    </>
  );
}

function MicrosoftLogo() {
  return (
    <svg width="20" height="20" viewBox="0 0 21 21" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="9" height="9" fill="#F25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
      <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
    </svg>
  );
}
