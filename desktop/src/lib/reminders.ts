import { addDays } from "date-fns";
import { iso, parse } from "./dates";

/** How many days ahead mobile reminders are scheduled. iOS keeps at most 64. */
export const REMINDER_DAYS = 14;

export interface PlannedReminder {
  /** `yyyymmdd` of the day, so each day has one stable 32-bit ID. */
  id: number;
  at: Date;
  body: string;
}

export interface ReminderInput {
  now: Date;
  today: string;
  /** `HH:MM`, 24-hour clock. */
  time: string;
  /** Active habit count. With none, there is nothing to remind about. */
  habitCount: number;
  /** Habits still open today, or null when today is not known yet. */
  remainingToday: number | null;
}

export function reminderId(day: string): number {
  return Number(day.replace(/-/g, ""));
}

/** True for IDs that `reminderId` makes, so other notifications stay. */
export function isReminderId(id: number): boolean {
  return Number.isInteger(id) && id >= 19000101 && id <= 29991231;
}

function atTime(day: string, time: string): Date | null {
  const [hours, minutes] = time.split(":").map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  const date = parse(day);
  date.setHours(hours, minutes, 0, 0);
  return date;
}

/**
 * The reminders to schedule on a phone, where the app cannot run in the
 * background. iOS cannot check the day when a notification fires, so each day
 * gets its own one-off notification. Today's one is left out once the day is
 * complete; the app schedules the plan again each time it opens or data changes.
 */
export function planReminders(input: ReminderInput): PlannedReminder[] {
  if (input.habitCount === 0) return [];
  const start = parse(input.today);
  const plan: PlannedReminder[] = [];

  for (let offset = 0; offset < REMINDER_DAYS; offset += 1) {
    const day = iso(addDays(start, offset));
    const at = atTime(day, input.time);
    if (!at || at.getTime() <= input.now.getTime()) continue;

    let body = "Record your habits for today.";
    if (offset === 0) {
      const remaining = input.remainingToday;
      if (remaining === 0) continue;
      if (remaining !== null) {
        body =
          remaining === 1
            ? "1 habit is not complete today."
            : `${remaining} habits are not complete today.`;
      }
    }
    plan.push({ id: reminderId(day), at, body });
  }
  return plan;
}
