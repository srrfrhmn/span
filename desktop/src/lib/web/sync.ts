/**
 * Optional sync for the web app: sign in with Google, and the data merges
 * with a copy in Firestore at `users/{uid}/span/{shard}`. Only that user can
 * read or write it (see `web/firestore.rules`).
 *
 * The data in the browser stays the main copy. On each change from the cloud,
 * the records merge into it (see `doc.ts`). Then any record that is newer here
 * goes up. Changes made offline go up the next time the app connects.
 *
 * Sync is off unless the build has a Firebase config in VITE_FIREBASE_CONFIG.
 * The Firebase SDK loads only then.
 */
import type { FirebaseOptions } from "firebase/app";
import type { User } from "firebase/auth";
import { create } from "zustand";
import { web } from "../platform";
import { cleanShard, newerThan, type Shard, type Shards } from "./doc";
import { webBackend } from ".";

export type SyncState =
  | { status: "signed-out" }
  | { status: "signed-in"; email: string; progress: "syncing" | "synced" | "offline" }
  | { status: "error"; message: string };

export const useSync = create<SyncState>(() => ({ status: "signed-out" }));

function readConfig(): FirebaseOptions | null {
  const raw = import.meta.env.VITE_FIREBASE_CONFIG;
  if (!raw) return null;
  try {
    const config = JSON.parse(raw) as FirebaseOptions;
    return config.apiKey && config.projectId ? config : null;
  } catch {
    console.warn("VITE_FIREBASE_CONFIG is not valid JSON. Sync is off.");
    return null;
  }
}

const config = readConfig();

/** True when this build can sync. */
export const canSync = web && config !== null;

async function load(options: FirebaseOptions) {
  const [appLib, authLib] = await Promise.all([import("firebase/app"), import("firebase/auth")]);
  const app = appLib.initializeApp(options);
  return { app, auth: authLib.getAuth(app), authLib };
}

type Firebase = Awaited<ReturnType<typeof load>>;

let loading: Promise<Firebase> | undefined;
const firebase = (): Promise<Firebase> =>
  config
    ? (loading ??= load(config))
    : Promise.reject(new Error("Sync is not available in this build."));

/** The signed-in user, and the last copy of each shard seen in the cloud. */
interface Session {
  fb: Awaited<ReturnType<typeof loadStore>>;
  uid: string;
  remote: Map<string, Shard>;
  stop: () => void;
}

let session: Session | null = null;

const setProgress = (progress: "syncing" | "synced" | "offline"): void => {
  useSync.setState((state) => (state.status === "signed-in" ? { ...state, progress } : state));
};

const fail = (error: unknown): void => {
  console.error("span sync", error);
  const refused =
    error instanceof Error && /permission|unauthorized|forbidden/i.test(error.message);
  useSync.setState({
    status: "error",
    message: refused
      ? "The cloud refused the data. Check the Firestore rules."
      : "Sync stopped because of an error. Reload the page to try again.",
  });
};

/** Sends the records of the given shards that are newer here than in the cloud. */
async function push(current: Session, ids: Iterable<string>): Promise<void> {
  const { doc, writeBatch } = current.fb.storeLib;
  const batch = writeBatch(current.fb.db);
  let count = 0;
  for (const id of ids) {
    const patch = newerThan(webBackend().store.shards[id], current.remote.get(id));
    if (!patch) continue;
    // A merge write adds and replaces records but keeps the others.
    batch.set(doc(current.fb.db, "users", current.uid, "span", id), patch, { merge: true });
    count += 1;
  }
  if (count === 0) return;
  setProgress(navigator.onLine ? "syncing" : "offline");
  try {
    await batch.commit();
    setProgress("synced");
  } catch (error) {
    fail(error);
  }
}

// Signed-out visits need Auth to restore a session, but never use Firestore.
async function loadStore(fb: Firebase) {
  const storeLib = await import("firebase/firestore");
  return { storeLib, db: storeLib.getFirestore(fb.app) };
}

function listen(fb: Session["fb"], user: User): Session {
  const { collection, onSnapshot } = fb.storeLib;
  const store = webBackend().store;
  useSync.setState({
    status: "signed-in",
    email: user.email ?? "your Google account",
    progress: "syncing",
  });

  const current: Session = { fb, uid: user.uid, remote: new Map(), stop: () => undefined };
  // Reconcile the whole local copy once, then just changed shards. Include
  // changes merged from other tabs since the last cloud snapshot.
  const pending = new Set(Object.keys(store.shards));
  const stopCloud = onSnapshot(
    collection(fb.db, "users", user.uid, "span"),
    (snapshot) => {
      // Firestore includes every document in the first set of changes.
      // Later snapshots normally contain just the month that changed.
      const updates: Shards = {};
      for (const { type, doc } of snapshot.docChanges()) {
        pending.add(doc.id);
        if (type === "removed") current.remote.delete(doc.id);
        else {
          const shard = cleanShard(doc.data());
          updates[doc.id] = shard;
          current.remote.set(doc.id, shard);
        }
      }
      if (store.merge(updates)) store.commit(true);
      if (!snapshot.metadata.hasPendingWrites) setProgress(navigator.onLine ? "synced" : "offline");
      void push(current, [...pending]);
      pending.clear();
    },
    fail,
  );
  const stopLocal = store.onChange((ids, outside) => {
    if (outside) {
      for (const id of ids) pending.add(id);
    } else void push(current, ids);
  });
  current.stop = () => {
    stopCloud();
    stopLocal();
  };
  return current;
}

let started = false;

/**
 * Starts sync if this build has it. Firebase keeps the sign-in between visits,
 * so a returning user syncs with no action. Data from the cloud reaches the
 * views through `onOutsideChange` in `index.ts`.
 */
export async function startSync(): Promise<void> {
  if (!canSync || started) return;
  started = true;
  try {
    const fb = await firebase();
    let generation = 0;
    fb.authLib.onAuthStateChanged(fb.auth, (user) => {
      const request = ++generation;
      session?.stop();
      session = null;
      if (!user) {
        useSync.setState({ status: "signed-out" });
        return;
      }
      void loadStore(fb)
        .then((store) => {
          if (request === generation) session = listen(store, user);
        })
        .catch((error: unknown) => {
          if (request === generation) fail(error);
        });
    });
  } catch (error) {
    fail(error);
  }
}

/** Signs in with a Google pop-up. Returns the account's email, or null if the user closed the pop-up. */
export async function signIn(): Promise<string | null> {
  const fb = await firebase();
  const provider = new fb.authLib.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    const result = await fb.authLib.signInWithPopup(fb.auth, provider);
    return result.user.email ?? "your Google account";
  } catch (error) {
    const code = isFirebaseError(error) ? error.code : "";
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request")
      return null;
    if (code === "auth/popup-blocked") {
      throw new Error("The browser blocked the sign-in window. Allow pop-ups for this site.", {
        cause: error,
      });
    }
    if (code === "auth/unauthorized-domain") {
      throw new Error("This site is not set up for sign-in. Add its domain in Firebase.", {
        cause: error,
      });
    }
    throw new Error("Sign-in did not complete. Try again.", { cause: error });
  }
}

const isFirebaseError = (error: unknown): error is { code: string } =>
  typeof error === "object" && error !== null && "code" in error && typeof error.code === "string";

/** Stops sync. The data stays in this browser. */
export async function signOut(): Promise<void> {
  const fb = await firebase();
  await fb.authLib.signOut(fb.auth); // onAuthStateChanged stops the session.
}
