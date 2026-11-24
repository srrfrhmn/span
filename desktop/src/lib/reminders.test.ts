import { describe, expect, it } from "vitest";
import { isReminderId, planReminders, REMINDER_DAYS, reminderId } from "./reminders";

const base = {
  today: "2026-11-24",
  time: "20:00",
  habitCount: 3,
};

describe("planReminders", () => {
  it("schedules today with the open habit count, then the days after", () => {
    const plan = planReminders({ ...base, now: new Date(2026, 10, 24, 9, 0), remainingToday: 2 });
    expect(plan).toHaveLength(REMINDER_DAYS);
    expect(plan[0]).toEqual({
      id: 20261124,
      at: new Date(2026, 10, 24, 20, 0),
      body: "2 habits are not complete today.",
    });
    expect(plan[1].id).toBe(20261125);
    expect(plan[1].body).toBe("Record your habits for today.");
    expect(plan[plan.length - 1].id).toBe(20261207);
  });

  it("uses the singular for one open habit", () => {
    const plan = planReminders({ ...base, now: new Date(2026, 10, 24, 9, 0), remainingToday: 1 });
    expect(plan[0].body).toBe("1 habit is not complete today.");
  });

  it("leaves out today when the day is complete", () => {
    const plan = planReminders({ ...base, now: new Date(2026, 10, 24, 9, 0), remainingToday: 0 });
    expect(plan[0].id).toBe(20261125);
    expect(plan).toHaveLength(REMINDER_DAYS - 1);
  });

  it("leaves out today when the reminder time has passed", () => {
    const plan = planReminders({ ...base, now: new Date(2026, 10, 24, 20, 0), remainingToday: 2 });
    expect(plan[0].id).toBe(20261125);
  });

  it("uses the general text when today is not loaded yet", () => {
    const plan = planReminders({ ...base, now: new Date(2026, 10, 24, 9, 0), remainingToday: null });
    expect(plan[0].body).toBe("Record your habits for today.");
  });

  it("schedules nothing without habits or with a bad time", () => {
    const now = new Date(2026, 10, 24, 9, 0);
    expect(planReminders({ ...base, now, habitCount: 0, remainingToday: null })).toEqual([]);
    expect(planReminders({ ...base, now, time: "", remainingToday: 1 })).toEqual([]);
  });

  it("crosses month and year ends", () => {
    const plan = planReminders({
      ...base,
      today: "2026-12-30",
      now: new Date(2026, 11, 30, 9, 0),
      remainingToday: 1,
    });
    expect(plan.map((item) => item.id).slice(0, 3)).toEqual([20261230, 20261231, 20270101]);
  });
});

describe("reminder IDs", () => {
  it("only claims IDs it makes", () => {
    expect(isReminderId(reminderId("2026-11-24"))).toBe(true);
    expect(isReminderId(1)).toBe(false);
    expect(isReminderId(-34234)).toBe(false);
  });
});
