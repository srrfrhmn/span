import { useEffect } from "react";
import { cancel, pending, Schedule, sendNotification as schedule } from "@tauri-apps/plugin-notification";
import { isPermissionGranted, requestPermission, sendNotification } from "../lib/notify";
import { api } from "../lib/ipc";
import { todayISO } from "../lib/dates";
import { isReminderId, planReminders } from "../lib/reminders";
import { useApp } from "../state/store";

const LAST_KEY = "span.reminder.last";
const TITLE = "span reminder";

// Mobile syncs run one at a time, across effect runs, so two quick changes
// cannot cancel and schedule at the same time and leave duplicates.
let mobileSync: Promise<void> = Promise.resolve();

function minutesOf(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return -1;
  return hours * 60 + minutes;
}

/**
 * Daily reminders. The desktop app stays alive in the tray, so it checks the
 * time every minute. A phone suspends the app, so it schedules the notifications
 * ahead with the system instead. The web app checks every minute too, but only
 * while a tab is open.
 */
export function useReminder() {
  const desktop = useApp((state) => state.desktop);
  const web = useApp((state) => state.web);
  useDesktopReminder(desktop || web);
  useMobileReminders(!desktop && !web);
}

/**
 * Fires one native notification a day, after the chosen time, when the day is
 * still unfinished. Runs only while the app is alive (tray included).
 */
function useDesktopReminder(active: boolean) {
  const settings = useApp((state) => state.settings);
  const ready = useApp((state) => state.ready);

  useEffect(() => {
    if (!active || !ready || !settings.reminderEnabled) return;
    let cancelled = false;

    const check = async () => {
      const today = todayISO();
      if (window.localStorage.getItem(LAST_KEY) === today) return;
      const now = new Date();
      if (now.getHours() * 60 + now.getMinutes() < minutesOf(settings.reminderTime)) return;

      try {
        let granted = await isPermissionGranted();
        if (!granted) {
          granted = (await requestPermission()) === "granted";
        }
        if (!granted || cancelled) return;

        const day = await api.getDay(today);
        if (cancelled) return;
        const remaining = Math.max(0, day.target - day.completed.length);
        if (remaining === 0 || day.target === 0) return;

        sendNotification({
          title: TITLE,
          body:
            remaining === 1
              ? "1 habit is not complete today."
              : `${remaining} habits are not complete today.`,
        });
        window.localStorage.setItem(LAST_KEY, today);
      } catch {
        // Notifications are best-effort; never interrupt the app for them.
      }
    };

    void check();
    const handle = window.setInterval(() => void check(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(handle);
    };
  }, [active, ready, settings.reminderEnabled, settings.reminderTime]);
}

/**
 * Keeps the next days of reminders scheduled with the system. It runs again
 * when the settings or any data change, and when the app comes back to the
 * front, so a completed day loses its reminder and the window moves forward.
 */
function useMobileReminders(active: boolean) {
  const ready = useApp((state) => state.ready);
  const enabled = useApp((state) => state.settings.reminderEnabled);
  const time = useApp((state) => state.settings.reminderTime);
  const habitCount = useApp((state) => state.habits.length);
  const dataVersion = useApp((state) => state.dataVersion);

  useEffect(() => {
    if (!active || !ready) return;
    let cancelled = false;

    const sync = async () => {
      try {
        const scheduled = await pending();
        const ours = scheduled.map((item) => item.id).filter(isReminderId);
        if (ours.length > 0) await cancel(ours);
        if (cancelled || !enabled || habitCount === 0) return;
        if (!(await isPermissionGranted())) return;

        const today = todayISO();
        const day = await api.getDay(today);
        if (cancelled) return;
        const remainingToday =
          day.target === 0 ? 0 : Math.max(0, day.target - day.completed.length);

        const plan = planReminders({ now: new Date(), today, time, habitCount, remainingToday });
        for (const item of plan) {
          schedule({
            id: item.id,
            title: TITLE,
            body: item.body,
            schedule: Schedule.at(item.at),
          });
        }
      } catch {
        // Notifications are best-effort; never interrupt the app for them.
      }
    };

    const queue = () => {
      mobileSync = mobileSync.then(sync);
    };

    queue();
    const onVisible = () => {
      if (document.visibilityState === "visible") queue();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, ready, enabled, time, habitCount, dataVersion]);
}
