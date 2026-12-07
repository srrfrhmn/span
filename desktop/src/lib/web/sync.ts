/**
 * Optional sync for the web app: sign in with Google, and the data merges
 * with a copy in Firestore at `users/{uid}/span/{shard}`. Only that user can
 * read or write it (see `firestore.rules`).
 *
 * The data in the browser stays the main copy. On each change from the cloud,
 * the records merge into it (see `doc.ts`). Then any record that is newer here
 * goes up. Changes made offline go up the next time the app connects.
 *
 * Sync is off unless the build has a Firebase config in VITE_FIREBASE_CONFIG.
 * The Firebase SDK loads only then.
 */
import type { FirebaseApp, FirebaseOptions } from "firebase/app";
import type { Auth, User } from "firebase/auth";
import type { Firestore, Unsubscribe } from "firebase/firestore";
import { create } from "zustand";
import { isWeb } from "../platform";
import { cleanShard, newerThan, type Shard, type Shards } from "./doc";
import { webBackend } from ".";

export type SyncStatus = "off" | "signed-out" | "connecting" | "synced" | "syncing" | "offline" | "error";

interface SyncState {
  status: SyncStatus;
  email: string | null;
  error: string | null;
}

export const useSync = create<SyncState>(() => ({ status: "off", email: null, error: null }));

function readConfig(): FirebaseOptions | null {
  const raw = import.meta.env.VITE_FIREBASE_CONFIG as string | undefined;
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
export const syncAvailable = (): boolean => isWeb() && config !== null;

interface Firebase {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  authLib: typeof import("firebase/auth");
  storeLib: typeof import("firebase/firestore");
}

let firebase: Firebase | null = null;
let stopListening: Unsubscribe | null = null;
let stopLocal: (() => void) | null = null;
/** The last copy of each shard seen in the cloud. */
let remote: Shards = {};

async function loadFirebase(): Promise<Firebase> {
  if (firebase) return firebase;
  const [appLib, authLib, storeLib] = await Promise.all([
    import("firebase/app"),
    import("firebase/auth"),
    import("firebase/firestore"),
  ]);
  const app = appLib.initializeApp(config!);
  firebase = {
    app,
    auth: authLib.getAuth(app),
    db: storeLib.getFirestore(app),
    authLib,
    storeLib,
  };
  return firebase;
}

const fail = (error: unknown) => {
  console.error("span sync", error);
  const message =
    error instanceof Error && /permission|unauthorized|forbidden/i.test(error.message)
      ? "The cloud refused the data. Check the Firestore rules."
      : "Sync stopped because of an error. Reload the page to try again.";
  useSync.setState({ status: "error", error: message });
};

/** Sends the records that are newer here than in the cloud. */
async function push(ids: string[]): Promise<void> {
  if (!firebase || !stopListening) return;
  const user = firebase.auth.currentUser;
  if (!user) return;
  const { doc, writeBatch } = firebase.storeLib;
  const store = webBackend().store;
  const batch = writeBatch(firebase.db);
  let count = 0;
  for (const id of ids) {
    const patch = newerThan(store.shards[id], remote[id]);
    if (!patch) continue;
    // A merge write adds and replaces records but keeps the others.
    batch.set(doc(firebase.db, "users", user.uid, "span", id), patch, { merge: true });
    count += 1;
  }
  if (count === 0) return;
  useSync.setState({ status: navigator.onLine ? "syncing" : "offline" });
  try {
    await batch.commit();
    useSync.setState({ status: "synced", error: null });
  } catch (error) {
    fail(error);
  }
}

function listen(user: User): void {
  const fb = firebase!;
  const { collection, onSnapshot } = fb.storeLib;
  const store = webBackend().store;
  remote = {};
  useSync.setState({ status: "connecting", email: user.email, error: null });

  stopListening = onSnapshot(
    collection(fb.db, "users", user.uid, "span"),
    { includeMetadataChanges: false },
    (snapshot) => {
      const next: Shards = {};
      for (const entry of snapshot.docs) next[entry.id] = cleanShard(entry.data()) as Shard;
      remote = next;

      let changed = false;
      for (const [id, shard] of Object.entries(next)) {
        if (store.merge(id, shard)) changed = true;
      }
      if (changed) store.commit(true);
      if (!snapshot.metadata.hasPendingWrites) {
        useSync.setState({ status: navigator.onLine ? "synced" : "offline" });
      }
      void push(Object.keys(store.shards));
    },
    fail,
  );

  stopLocal = store.onChange((ids, fromRemote) => {
    if (!fromRemote) void push(ids);
  });
}

function stop(): void {
  stopListening?.();
  stopLocal?.();
  stopListening = null;
  stopLocal = null;
  remote = {};
}

/**
 * Starts sync if this build has it. Firebase keeps the sign-in between visits,
 * so a returning user syncs with no action. Data from the cloud reaches the
 * views through `onOutsideChange` in `index.ts`.
 */
export async function startSync(): Promise<void> {
  if (!syncAvailable()) return;
  useSync.setState({ status: "signed-out" });
  try {
    const fb = await loadFirebase();
    fb.authLib.onAuthStateChanged(fb.auth, (user) => {
      stop();
      if (user) listen(user);
      else useSync.setState({ status: "signed-out", email: null, error: null });
    });
  } catch (error) {
    fail(error);
  }
}

export async function signIn(): Promise<void> {
  const fb = await loadFirebase();
  const provider = new fb.authLib.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    await fb.authLib.signInWithPopup(fb.auth, provider);
  } catch (error) {
    const code = (error as { code?: string }).code ?? "";
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return;
    if (code === "auth/popup-blocked") {
      throw new Error("The browser blocked the sign-in window. Allow pop-ups for this site.");
    }
    if (code === "auth/unauthorized-domain") {
      throw new Error("This site is not set up for sign-in. Add its domain in Firebase.");
    }
    throw new Error("Sign-in did not complete. Try again.");
  }
}

/** Stops sync. The data stays in this browser. */
export async function signOut(): Promise<void> {
  if (!firebase) return;
  stop();
  await firebase.authLib.signOut(firebase.auth);
}
