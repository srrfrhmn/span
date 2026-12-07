import type { Api } from "../ipc";
import { WebBackend } from "./backend";
import { DocStore, memoryStorage, parseSaved, STORAGE_KEY, type Storage } from "./doc";

/** Local storage, or memory if the browser blocks storage (some private modes). */
function browserStorage(): Storage {
  try {
    localStorage.getItem(STORAGE_KEY);
    return localStorage;
  } catch {
    return memoryStorage();
  }
}

let backend: WebBackend | undefined;

/** The one backend of the web app. Changes that other tabs save merge into it. */
export function webBackend(): WebBackend {
  if (backend) return backend;
  const store = new DocStore(browserStorage());
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
      // Merge what another tab saved, so this tab does not write over it.
      if (event.key === STORAGE_KEY && store.merge(parseSaved(event.newValue).shards))
        store.commit(true);
    });
  }
  backend = new WebBackend(store);
  return backend;
}

/** Runs `changed` when data comes from another tab or from the cloud. Returns a function that stops it. */
export function onOutsideChange(changed: () => void): () => void {
  return webBackend().store.onChange((_, outside) => {
    if (outside) changed();
  });
}

/** Makes a sync backend call look like a Tauri command: async, and an error rejects. */
const run =
  <A extends unknown[], R>(call: (...args: A) => R) =>
  (...args: A): Promise<R> =>
    new Promise((resolve) => {
      resolve(call(...args));
    });

const unavailable = (): Promise<never> =>
  Promise.reject(new Error("This action is not available in the web app."));

/** The same API as the Rust commands in `ipc.ts`, answered in the browser. */
export function webApi(): Api {
  const db = webBackend();
  return {
    bootstrap: run(() => db.bootstrap()),
    getDay: run((day: string) => db.getDay(day)),
    toggle: run((habitId: number, day: string) => db.toggle(habitId, day)),
    toggleStep: run((stepId: number, day: string) => db.toggleStep(stepId, day)),
    addStep: run((habitId: number, name: string) => db.addStep(habitId, name)),
    renameStep: run((id: number, name: string) => db.renameStep(id, name)),
    deleteStep: run((id: number) => db.deleteStep(id)),
    rangeSummary: run((start: string, end: string) => db.rangeSummary(start, end)),
    completionsRange: run((start: string, end: string) => db.completionsRange(start, end)),
    listHabits: run(() => db.listHabits()),
    listArchivedHabits: run(() => db.listArchivedHabits()),
    createHabit: run((name: string) => db.createHabit(name)),
    renameHabit: run((id: number, name: string) => db.renameHabit(id, name)),
    reorderHabits: run((ids: number[]) => db.reorderHabits(ids)),
    archiveHabit: run((id: number) => db.archiveHabit(id)),
    restoreHabit: run((id: number) => db.restoreHabit(id)),
    deleteHabit: run((id: number) => db.deleteHabit(id)),
    getSettings: run(() => db.settings()),
    updateSettings: run((patch: Parameters<Api["updateSettings"]>[0]) => db.updateSettings(patch)),
    streak: run((through?: string) => db.streak(through ?? null)),
    stats: run((start: string, end: string) => db.stats(start, end)),
    getNote: run((day: string) => db.getNote(day)),
    setNote: run((day: string, body: string) => db.setNote(day, body)),
    importLegacy: () => Promise.resolve(false),
    // Files and backups on disk: the web app exports and imports through the browser.
    exportTo: unavailable,
    exportToDocuments: unavailable,
    importFrom: unavailable,
    backupNow: unavailable,
  };
}
