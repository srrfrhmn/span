import { create } from "zustand";
import { todayISO } from "../lib/dates";
import { web } from "../lib/platform";
import {
  api,
  type DayState,
  type Habit,
  type ISODate,
  type Settings,
  type SettingsPatch,
} from "../lib/ipc";

export type View = "today" | "month" | "year" | "life" | "settings";

export interface Toast {
  id: number;
  message: string;
  tone: "info" | "success" | "error";
}

export const fallbackSettings: Settings = {
  theme: "forest",
  startDate: todayISO(),
  birthDate: "1996-01-01",
  lifespan: 85,
  weekStart: 1,
  reduceMotion: false,
  reminderEnabled: false,
  reminderTime: "20:00",
  minimizeToTray: true,
  launchAtLogin: false,
  onboarded: false,
};

export function applyTheme(settings: Settings): void {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.dataset.motion = settings.reduceMotion ? "reduced" : "full";
  root.style.colorScheme = settings.theme === "paper" ? "light" : "dark";
}

/**
 * A first guess until the backend reports its platform, so a phone does not
 * flash desktop window controls while the app starts. A browser has no
 * window controls of its own.
 */
const guessDesktop = (): boolean =>
  !web &&
  (typeof navigator === "undefined" || !/iPhone|iPad|iPod|Android/i.test(navigator.userAgent));

/**
 * Lets the CSS drop the titlebar row and add safe-area space on a phone. The
 * web app gets its own shell: no titlebar, but maybe a keyboard and a mouse.
 */
function applyShell(desktop: boolean): boolean {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.shell = web ? "web" : desktop ? "desktop" : "mobile";
  }
  return desktop;
}

export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "An error occurred.";
}

interface AppStore {
  ready: boolean;
  error: string | null;
  view: View;
  selectedDay: ISODate;
  today: ISODate;
  settings: Settings;
  habits: Habit[];
  archived: Habit[];
  day: DayState | null;
  streak: number;
  legacyAvailable: boolean;
  dataDir: string;
  desktop: boolean;
  dataVersion: number;
  toasts: Toast[];
  init: () => Promise<void>;
  reload: () => Promise<void>;
  loadDay: (day: ISODate) => Promise<void>;
  selectDay: (day: ISODate) => Promise<void>;
  setView: (view: View) => void;
  toggle: (habitId: number) => Promise<void>;
  toggleStep: (habitId: number, stepId: number) => Promise<void>;
  saveSettings: (patch: SettingsPatch) => Promise<Settings>;
  addHabit: (name: string) => Promise<void>;
  renameHabit: (id: number, name: string) => Promise<void>;
  reorderHabits: (ids: number[]) => Promise<void>;
  archiveHabit: (id: number) => Promise<void>;
  restoreHabit: (id: number) => Promise<void>;
  deleteHabit: (id: number) => Promise<void>;
  addStep: (habitId: number, name: string) => Promise<void>;
  renameStep: (id: number, name: string) => Promise<void>;
  deleteStep: (id: number) => Promise<void>;
  loadArchived: () => Promise<void>;
  setNote: (day: ISODate, body: string) => Promise<void>;
  toast: (message: string, tone?: Toast["tone"]) => void;
  dismissToast: (id: number) => void;
}

let toastId = 0;

const sortIds = (ids: Iterable<number>): number[] => [...ids].sort((a, b) => a - b);

const isComplete = (day: DayState): boolean => day.target > 0 && day.completed.length >= day.target;

export const useApp = create<AppStore>((set, get) => ({
  ready: false,
  error: null,
  view: "today",
  selectedDay: todayISO(),
  today: todayISO(),
  settings: fallbackSettings,
  habits: [],
  archived: [],
  day: null,
  streak: 0,
  legacyAvailable: false,
  dataDir: "",
  desktop: applyShell(guessDesktop()),
  dataVersion: 0,
  toasts: [],

  init: async () => {
    try {
      const boot = await api.bootstrap();
      applyTheme(boot.settings);
      set({
        ready: true,
        error: null,
        settings: boot.settings,
        habits: boot.today.habits,
        today: boot.today.day,
        selectedDay: boot.today.day,
        day: boot.today,
        view: "today",
        streak: boot.today.streak,
        legacyAvailable: boot.legacyAvailable,
        dataDir: boot.dataDir,
        desktop: applyShell(boot.desktop),
      });
    } catch (error) {
      set({ ready: true, error: errorMessage(error) });
    }
  },

  reload: async () => {
    try {
      const boot = await api.bootstrap();
      applyTheme(boot.settings);
      // After midnight, someone looking at "today" should land on the new today.
      const selected = get().selectedDay;
      const day = selected === get().today || selected === boot.today.day
        ? boot.today
        : await api.getDay(selected);
      set({
        settings: boot.settings,
        habits: boot.today.habits,
        today: boot.today.day,
        ...(get().selectedDay === selected ? { day, selectedDay: day.day } : {}),
        streak: boot.today.streak,
        legacyAvailable: boot.legacyAvailable,
        dataDir: boot.dataDir,
        desktop: applyShell(boot.desktop),
        dataVersion: get().dataVersion + 1,
      });
      if (get().view === "settings") {
        await get().loadArchived();
      }
    } catch (error) {
      get().toast(errorMessage(error), "error");
    }
  },

  loadDay: async (day) => {
    try {
      const state = await api.getDay(day);
      if (get().selectedDay === day) set({ day: state, streak: state.streak });
    } catch (error) {
      get().toast(errorMessage(error), "error");
    }
  },

  selectDay: async (day) => {
    if (day === get().selectedDay && get().day?.day === day) {
      get().setView("today");
      return;
    }
    set({ selectedDay: day, view: "today" });
    await get().loadDay(day);
  },

  setView: (view) => set({ view }),

  toggle: async (habitId) => {
    const current = get().day;
    if (!current || current.day !== get().selectedDay) return;
    const completed = new Set(current.completed);
    const wasDone = completed.has(habitId);
    if (wasDone) completed.delete(habitId);
    else completed.add(habitId);
    set({ day: { ...current, completed: sortIds(completed) } });
    try {
      const fresh = await api.toggle(habitId, current.day);
      set((state) => ({
        ...(state.selectedDay === fresh.day ? { day: fresh } : {}),
        streak: fresh.streak,
        dataVersion: state.dataVersion + 1,
      }));
      if (!wasDone && isComplete(fresh)) get().toast("All habits complete.", "success");
    } catch (error) {
      // Re-read the day rather than restoring the snapshot taken before this
      // tap, which would also undo any later tap that did succeed.
      get().toast(errorMessage(error), "error");
      await get().loadDay(current.day);
    }
  },

  toggleStep: async (habitId, stepId) => {
    const current = get().day;
    const habit = current?.habits.find((entry) => entry.id === habitId);
    if (!current || !habit || current.day !== get().selectedDay) return;
    // The backend checks in the habit when all of its subtasks are ticked.
    const checked = new Set(current.checkedSteps);
    if (checked.has(stepId)) checked.delete(stepId);
    else checked.add(stepId);
    const completed = new Set(current.completed);
    const wasDone = completed.has(habitId);
    if (habit.steps.every((step) => checked.has(step.id))) completed.add(habitId);
    else completed.delete(habitId);
    set({
      day: { ...current, checkedSteps: sortIds(checked), completed: sortIds(completed) },
    });
    try {
      const fresh = await api.toggleStep(stepId, current.day);
      // A partial subtask changes neither the heatmaps nor the reminder plan.
      const changed = wasDone !== fresh.completed.includes(habitId);
      set((state) => ({
        ...(state.selectedDay === fresh.day ? { day: fresh } : {}),
        streak: fresh.streak,
        dataVersion: state.dataVersion + Number(changed),
      }));
      if (!wasDone && fresh.completed.includes(habitId) && isComplete(fresh)) {
        get().toast("All habits complete.", "success");
      }
    } catch (error) {
      get().toast(errorMessage(error), "error");
      await get().loadDay(current.day);
    }
  },

  saveSettings: async (patch) => {
    const settings = await api.updateSettings(patch);
    set({ settings });
    applyTheme(settings);
    return settings;
  },

  addHabit: async (name) => {
    try {
      const habits = await api.createHabit(name);
      set({ habits, dataVersion: get().dataVersion + 1 });
      await get().loadDay(get().selectedDay);
    } catch (error) {
      get().toast(errorMessage(error), "error");
      throw error;
    }
  },

  renameHabit: async (id, name) => {
    try {
      const habits = await api.renameHabit(id, name);
      set({ habits });
      await get().loadDay(get().selectedDay);
    } catch (error) {
      get().toast(errorMessage(error), "error");
      throw error;
    }
  },

  reorderHabits: async (ids) => {
    const optimistic = ids
      .map((id) => get().habits.find((habit) => habit.id === id))
      .filter((habit): habit is Habit => Boolean(habit));
    set({ habits: optimistic });
    try {
      const habits = await api.reorderHabits(ids);
      set({ habits });
    } catch (error) {
      set({ habits: await api.listHabits() });
      get().toast(errorMessage(error), "error");
    }
  },

  archiveHabit: async (id) => {
    try {
      const habits = await api.archiveHabit(id);
      set({ habits, dataVersion: get().dataVersion + 1 });
      await get().loadArchived();
      await get().loadDay(get().selectedDay);
      get().toast("Habit archived. Its history is kept.", "info");
    } catch (error) {
      get().toast(errorMessage(error), "error");
    }
  },

  restoreHabit: async (id) => {
    try {
      const habits = await api.restoreHabit(id);
      set({ habits, dataVersion: get().dataVersion + 1 });
      await Promise.all([get().loadArchived(), get().loadDay(get().selectedDay)]);
      get().toast("Habit restored.", "success");
    } catch (error) {
      get().toast(errorMessage(error), "error");
    }
  },

  deleteHabit: async (id) => {
    try {
      const habits = await api.deleteHabit(id);
      set({ habits, dataVersion: get().dataVersion + 1 });
      await Promise.all([get().loadArchived(), get().loadDay(get().selectedDay)]);
      get().toast("Habit deleted.", "info");
    } catch (error) {
      get().toast(errorMessage(error), "error");
    }
  },

  addStep: async (habitId, name) => {
    try {
      const habits = await api.addStep(habitId, name);
      set({ habits, dataVersion: get().dataVersion + 1 });
      await get().loadDay(get().selectedDay);
    } catch (error) {
      get().toast(errorMessage(error), "error");
      throw error;
    }
  },

  renameStep: async (id, name) => {
    try {
      const habits = await api.renameStep(id, name);
      set({ habits });
      await get().loadDay(get().selectedDay);
    } catch (error) {
      get().toast(errorMessage(error), "error");
      throw error;
    }
  },

  deleteStep: async (id) => {
    try {
      const habits = await api.deleteStep(id);
      set({ habits, dataVersion: get().dataVersion + 1 });
      await get().loadDay(get().selectedDay);
    } catch (error) {
      get().toast(errorMessage(error), "error");
    }
  },

  loadArchived: async () => {
    try {
      const archived = await api.listArchivedHabits();
      set({ archived });
    } catch (error) {
      get().toast(errorMessage(error), "error");
    }
  },

  setNote: async (day, body) => {
    try {
      const note = await api.setNote(day, body);
      set((state) =>
        state.day && state.day.day === day
          ? { day: { ...state.day, note } }
          : state,
      );
    } catch (error) {
      get().toast(errorMessage(error), "error");
    }
  },

  toast: (message, tone = "info") => {
    const id = ++toastId;
    set((state) => ({ toasts: [...state.toasts, { id, message, tone }] }));
    window.setTimeout(() => get().dismissToast(id), 4200);
  },

  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
}));
