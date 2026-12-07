import { Check, Cloud } from "lucide-react";
import { useState } from "react";
import { signIn, useSync } from "../lib/web/sync";
import { errorMessage, useApp } from "../state/store";

/** Web app with sync: the Sign in with Google button. Shows a message when sign-in completes. */
export function SignInButton(): React.JSX.Element {
  const toast = useApp((state) => state.toast);
  const [busy, setBusy] = useState(false);

  const click = async () => {
    setBusy(true);
    try {
      const account = await signIn();
      if (account) toast(`Signed in as ${account}. Sync is on.`, "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <button className="btn primary" disabled={busy} onClick={() => void click()}>
      <Cloud size={15} /> {busy ? "Signing in…" : "Sign in with Google"}
    </button>
  );
}

/**
 * The Data step of setup in the web app with sync. Sign-in merges the
 * account's data into this browser. If that data finished setup on another
 * device, the app leaves setup by itself.
 */
export function SyncSignIn(): React.JSX.Element {
  const sync = useSync();
  if (sync.status === "signed-out") {
    return (
      <>
        <SignInButton />
        <p className="onboarding__fine">
          If you use span on another device, sign in to get your data. Or select Next to start with
          no data.
        </p>
      </>
    );
  }
  return (
    <>
      <div className="onboarding__note" role="status">
        <Check size={14} />
        <span>
          {sync.status === "error" ? (
            sync.message
          ) : (
            <>
              Signed in as <strong>{sync.email}</strong>.{" "}
              {sync.progress === "syncing" ? "Getting your data…" : "Sync is on."}
            </>
          )}
        </span>
      </div>
      <p className="onboarding__fine">
        If this account has data from another device, span opens it when it arrives. If not, select
        Next to continue setup.
      </p>
    </>
  );
}
