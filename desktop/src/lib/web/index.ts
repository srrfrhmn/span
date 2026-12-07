import { WebBackend } from "./backend";
import { DocStore, memoryStorage, STORAGE_KEY } from "./doc";

let backend: WebBackend | null = null;

/** The one backend of the web app, with its data in the browser's local storage. */
export function webBackend(): WebBackend {
  if (!backend) {
    let storage;
    try {
      storage = window.localStorage;
      storage.getItem("span.probe");
    } catch {
      // Private modes can block storage. The app still works until the tab closes.
      storage = memoryStorage();
    }
    const store = new DocStore(storage);
    backend = new WebBackend(store);
    window.addEventListener("storage", (event) => {
      if (event.key === STORAGE_KEY && store.absorb(event.newValue)) store.commit(true);
    });
  }
  return backend;
}

/**
 * Runs `changed` when data comes from outside this tab: from another tab, or
 * from the cloud. Returns a function that stops it.
 */
export function onOutsideChange(changed: () => void): () => void {
  return webBackend().store.onChange((_, outside) => {
    if (outside) changed();
  });
}

type Args = Record<string, unknown>;

/** Answers the Rust command names in `ipc.ts`, so the views do not change. */
export async function webInvoke<T>(command: string, args: Args = {}): Promise<T> {
  const db = webBackend();
  const a = args as Record<string, never>;
  const run = (): unknown => {
    switch (command) {
      case "bootstrap":
        return db.bootstrap();
      case "get_day":
        return db.getDay(a.day);
      case "toggle_completion":
        return db.toggle(a.habitId, a.day);
      case "range_summary":
        return db.rangeSummary(a.start, a.end);
      case "completions_range":
        return db.completionsRange(a.start, a.end);
      case "list_habits":
        return db.listHabits();
      case "list_archived_habits":
        return db.listArchivedHabits();
      case "create_habit":
        return db.createHabit(a.name);
      case "rename_habit":
        return db.renameHabit(a.id, a.name);
      case "reorder_habits":
        return db.reorderHabits(a.ids);
      case "archive_habit":
        return db.archiveHabit(a.id);
      case "restore_habit":
        return db.restoreHabit(a.id);
      case "delete_habit":
        return db.deleteHabit(a.id);
      case "get_settings":
        return db.settings();
      case "update_settings":
        return db.updateSettings(a.patch);
      case "streak":
        return db.streak(a.through ?? null);
      case "stats":
        return db.stats(a.start, a.end);
      case "get_note":
        return db.getNote(a.day);
      case "set_note":
        return db.setNote(a.day, a.body);
      case "import_legacy":
        return false;
      default:
        throw new Error("This action is not available in the web app.");
    }
  };
  return run() as T;
}
