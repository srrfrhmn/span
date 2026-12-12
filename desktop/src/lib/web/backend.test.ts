import { describe, expect, it } from "vitest";
import { WebBackend } from "./backend";
import { DocStore, memoryStorage, newerThan } from "./doc";

const TODAY = "2026-12-06";
const YESTERDAY = "2026-12-05";

function fresh(today = TODAY) {
  const storage = memoryStorage();
  const db = new WebBackend(new DocStore(storage), () => today);
  return { db, storage };
}

/** The same checks as the Rust tests in `db.rs`, run against the web backend. */
describe("web backend", () => {
  it("opens with defaults", () => {
    const { db } = fresh();
    const settings = db.settings();
    expect(settings.theme).toBe("forest");
    expect(settings.weekStart).toBe(1);
    expect(settings.reminderTime).toBe("20:00");
    expect(settings.startDate).toBe(TODAY);
    expect(settings.onboarded).toBe(false);
    expect(db.listHabits()).toEqual([]);
    expect(db.bootstrap().platform).toBe("web");
  });

  it("rejects bad days", () => {
    const { db } = fresh();
    expect(() => db.getDay("2026-13-01")).toThrow("Use the date format YYYY-MM-DD.");
    expect(() => db.getDay("2026-1-01")).toThrow();
    expect(() => db.getDay("not-a-date")).toThrow();
    expect(() => db.getDay("2026-02-30")).toThrow();
  });

  it("tracks targets and streaks when toggling", () => {
    const { db } = fresh();
    db.createHabit("Read");
    db.createHabit("Move");
    const state = db.getDay(TODAY);
    expect(state.target).toBe(2);
    expect(state.completed).toEqual([]);

    const [first, second] = state.habits.map((habit) => habit.id);
    const afterFirst = db.toggle(first, TODAY);
    expect(afterFirst.completed).toEqual([first]);
    expect(afterFirst.streak).toBe(0);

    const afterSecond = db.toggle(second, TODAY);
    expect(afterSecond.completed).toHaveLength(2);
    expect(afterSecond.streak).toBe(1);
    expect(db.streak(null)).toEqual({ current: 1, best: 1 });

    expect(db.toggle(first, TODAY).completed).toEqual([second]);
  });

  it("refuses future check-ins", () => {
    const { db } = fresh();
    const [habit] = db.createHabit("Read");
    expect(() => db.toggle(habit.id, "2026-12-07")).toThrow("You cannot change a future day.");
  });

  it("keeps at least one active habit and caps them at ten", () => {
    const { db } = fresh();
    const [only] = db.createHabit("Only");
    expect(() => db.archiveHabit(only.id)).toThrow("You must have at least one active habit.");
    expect(() => db.deleteHabit(only.id)).toThrow("You must have at least one active habit.");
    for (let index = 1; index < 10; index += 1) db.createHabit(`Habit ${index}`);
    expect(() => db.createHabit("One too many")).toThrow("maximum of 10");
  });

  it("saves, trims and clears notes", () => {
    const { db } = fresh();
    expect(db.getNote(TODAY)).toBeNull();
    expect(db.setNote(TODAY, "  a good day  ")).toBe("a good day");
    expect(db.getNote(TODAY)).toBe("a good day");
    expect(db.setNote(TODAY, "   ")).toBeNull();
    expect(db.getNote(TODAY)).toBeNull();
  });

  it("renames and reorders", () => {
    const { db } = fresh();
    const first = db.createHabit("One")[0].id;
    const second = db.createHabit("Two")[1].id;
    expect(db.renameHabit(first, "  Uno  ")[0].name).toBe("Uno");
    const reordered = db.reorderHabits([second, first]);
    expect(reordered.map((habit) => habit.id)).toEqual([second, first]);
    expect(() => db.reorderHabits([first])).toThrow("The habit list changed. Try again.");
  });

  it("does not complete the day when a checked habit is archived", () => {
    const { db } = fresh();
    db.createHabit("A");
    db.createHabit("B");
    const [a, b, c] = db.createHabit("C").map((habit) => habit.id);

    db.toggle(a, TODAY);
    db.archiveHabit(a);
    let state = db.toggle(b, TODAY);
    expect(state.target).toBe(2);
    expect(state.completed).toEqual([b]);
    expect(state.streak).toBe(0);
    expect(db.rangeSummary(TODAY, TODAY)[0].count).toBe(1);

    state = db.toggle(c, TODAY);
    expect(state.completed).toHaveLength(2);
    expect(state.streak).toBe(1);

    db.restoreHabit(a);
    state = db.getDay(TODAY);
    expect(state.target).toBe(3);
    expect(state.completed).toHaveLength(3);
  });

  it("keeps the earlier history of an archived habit", () => {
    const { db } = fresh();
    db.createHabit("A");
    const a = db.createHabit("B")[0].id;
    db.toggle(a, YESTERDAY);
    db.archiveHabit(a);
    expect(db.rangeSummary(YESTERDAY, YESTERDAY)[0].count).toBe(1);
    expect(db.getDay(YESTERDAY).completed).toEqual([a]);
  });

  it("saves settings after the expected age has passed", () => {
    const { db } = fresh();
    db.store.put("meta", "settings", "birth_date", "1930-01-01");
    expect(db.updateSettings({ theme: "ocean" }).theme).toBe("ocean");
    expect(() => db.updateSettings({ lifespan: 80 })).toThrow(
      "The expected age must be more than your current age.",
    );
  });

  it("exports and imports a backup", () => {
    const { db } = fresh();
    const [habit] = db.createHabit("Write");
    db.toggle(habit.id, TODAY);
    db.setNote(TODAY, "a line");
    const json = db.exportJson();

    db.createHabit("Extra");
    expect(db.listHabits()).toHaveLength(2);

    const result = db.importJson(json);
    expect(result).toMatchObject({ habits: 1, completions: 1, notes: 1 });
    expect(db.listHabits()).toHaveLength(1);
    const state = db.getDay(TODAY);
    expect(state.completed).toEqual([habit.id]);
    expect(state.note).toBe("a line");
    expect(db.settings().onboarded).toBe(true);
  });

  it("imports a desktop backup and leaves data alone after a bad one", () => {
    const { db } = fresh();
    const [keep] = db.createHabit("Keep me");
    db.toggle(keep.id, TODAY);

    const desktop = {
      version: 1,
      exportedAt: "2026-12-01T10:00:00+01:00",
      app: "span",
      settings: { theme: "ocean", start_date: "2026-11-01", mystery: "value" },
      habits: [
        { id: 1, name: "Stretch", position: 0, archived: false },
        { id: 2, name: "Old", position: 1, archived: true, archivedOn: null },
      ],
      completions: [
        { habitId: 1, day: "2026-11-30" },
        { habitId: 9999, day: "2026-11-30" },
        { habitId: 1, day: "not-a-day" },
      ],
      targets: [{ day: "2026-11-30", total: 1 }],
      notes: [{ day: "2026-02-30", body: "bad day" }],
    };

    const duplicate = { ...desktop, habits: [desktop.habits[0], desktop.habits[0]] };
    expect(() => db.importJson(JSON.stringify(duplicate))).toThrow("same habit two times");
    expect(() => db.importJson("{}")).toThrow("This file is not a span backup.");
    expect(() => db.importJson(JSON.stringify({ ...desktop, version: 2 }))).toThrow(
      "newer version",
    );
    expect(db.listHabits()[0].name).toBe("Keep me");

    const result = db.importJson(JSON.stringify(desktop));
    expect(result).toEqual({ habits: 2, completions: 1, days: 1, notes: 0 });
    expect(db.listHabits().map((habit) => habit.name)).toEqual(["Stretch"]);
    expect(db.getDay(TODAY).completed).toEqual([]);
    expect(db.settings().theme).toBe("ocean");
    expect(db.settings().startDate).toBe("2026-11-01");
    expect(db.rangeSummary("2026-11-30", "2026-11-30")).toEqual([
      { day: "2026-11-30", count: 1, target: 1 },
    ]);
  });

  it("keeps its data after a reload", () => {
    const { db, storage } = fresh();
    const [habit] = db.createHabit("Read");
    db.toggle(habit.id, TODAY);
    const again = new WebBackend(new DocStore(storage), () => TODAY);
    expect(again.getDay(TODAY).completed).toEqual([habit.id]);
  });

  it("computes stats", () => {
    const { db } = fresh();
    const [habit] = db.createHabit("Read");
    db.updateSettings({ startDate: "2026-12-01" });
    db.toggle(habit.id, "2026-12-04");
    db.toggle(habit.id, YESTERDAY);
    const stats = db.stats("2026-12-01", TODAY);
    expect(stats).toMatchObject({ days: 6, perfectDays: 2, activeDays: 2, bestStreak: 2 });
    expect(stats.perHabit[0]).toMatchObject({ habitId: habit.id, completions: 2 });
    expect(db.streak(null)).toEqual({ current: 2, best: 2 });
  });
});

/** Copies every shard of `from` into `to`, as sync does through the cloud. */
function exchange(from: WebBackend, to: WebBackend) {
  for (const [id, shard] of Object.entries(from.store.shards)) {
    const patch = newerThan(shard, to.store.shards[id]);
    if (patch) to.store.merge({ [id]: patch });
  }
  to.store.commit(true);
}

/** A habit with two subtasks, and a plain habit. */
function habitWithSteps(db: WebBackend) {
  const [habit] = db.createHabit("Morning");
  db.createHabit("Read");
  db.addStep(habit.id, "Stretch");
  const habits = db.addStep(habit.id, "Shower");
  const { steps } = habits[0];
  expect(steps.map((step) => step.name)).toEqual(["Stretch", "Shower"]);
  return { habit: habit.id, first: steps[0].id, second: steps[1].id };
}

describe("subtasks", () => {
  it("complete their habit only when all are ticked", () => {
    const { db } = fresh();
    const { habit, first, second } = habitWithSteps(db);
    expect(() => db.toggle(habit, TODAY)).toThrow(
      "To check in this habit, complete all of its subtasks.",
    );

    let state = db.toggleStep(first, TODAY);
    expect(state.completed).toEqual([]);
    expect(state.checkedSteps).toEqual([first]);
    expect(state.target).toBe(2);

    state = db.toggleStep(second, TODAY);
    expect(state.completed).toEqual([habit]);
    expect(state.checkedSteps).toEqual([first, second].sort((a, b) => a - b));
    expect(db.rangeSummary(TODAY, TODAY)[0].count).toBe(1);

    state = db.toggleStep(first, TODAY);
    expect(state.completed).toEqual([]);
    expect(state.checkedSteps).toEqual([second]);

    expect(() => db.toggleStep(first, "2026-12-07")).toThrow("You cannot change a future day.");
    expect(() => db.toggleStep(9999, TODAY)).toThrow("This subtask does not exist.");
  });

  it("change only today when they are added or deleted", () => {
    const { db } = fresh();
    const { habit, first, second } = habitWithSteps(db);
    const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b);
    for (const day of [YESTERDAY, TODAY]) {
      db.toggleStep(first, day);
      db.toggleStep(second, day);
    }

    const third = db.addStep(habit, "Journal")[0].steps[2].id;
    expect(db.getDay(TODAY).completed).toEqual([]);
    expect(db.getDay(TODAY).checkedSteps).toEqual(sorted([first, second]));
    expect(db.getDay(YESTERDAY).completed).toEqual([habit]);
    expect(db.getDay(YESTERDAY).checkedSteps).toEqual(sorted([first, second, third]));

    db.deleteStep(third);
    expect(db.getDay(TODAY).completed).toEqual([habit]);

    db.renameStep(first, "  Yoga ");
    expect(db.listHabits()[0].steps[0].name).toBe("Yoga");
    expect(() => db.addStep(habit, " ")).toThrow("Enter a subtask name.");
    for (let index = 2; index < 10; index += 1) db.addStep(habit, `Step ${String(index)}`);
    expect(() => db.addStep(habit, "One too many")).toThrow(
      "A habit can have a maximum of 10 subtasks.",
    );

    db.archiveHabit(habit);
    expect(() => db.toggleStep(first, TODAY)).toThrow("You cannot change an archived habit.");
    db.deleteHabit(habit);
    expect(db.listArchivedHabits()).toEqual([]);
    expect(() => db.toggleStep(first, TODAY)).toThrow("This subtask does not exist.");
  });

  it("stay in a backup, and an old backup still imports", () => {
    const { db } = fresh();
    const { habit, first } = habitWithSteps(db);
    db.toggleStep(first, TODAY);
    const json = db.exportJson();

    db.deleteStep(first);
    db.importJson(json);
    const morning = db.listHabits().find((entry) => entry.id === habit);
    expect(morning?.steps).toHaveLength(2);
    expect(db.getDay(TODAY).checkedSteps).toEqual([first]);

    db.importJson(json.replace('"stepChecks"', '"unused"'));
    expect(db.getDay(TODAY).checkedSteps).toEqual([]);
  });

  it("sync between devices", () => {
    const phone = fresh().db;
    const laptop = fresh().db;
    const { habit, first, second } = habitWithSteps(phone);
    exchange(phone, laptop);
    expect(laptop.listHabits()[0].steps).toHaveLength(2);

    laptop.toggleStep(first, TODAY);
    laptop.toggleStep(second, TODAY);
    exchange(laptop, phone);
    expect(phone.getDay(TODAY).completed).toEqual([habit]);
  });
});

describe("sync merge", () => {
  it("merges changes from two devices record by record", () => {
    const phone = fresh().db;
    const laptop = fresh().db;
    const [read] = phone.createHabit("Read");
    exchange(phone, laptop);
    expect(laptop.listHabits().map((habit) => habit.name)).toEqual(["Read"]);

    // Both devices change different things while offline.
    phone.toggle(read.id, TODAY);
    laptop.setNote(TODAY, "from the laptop");
    laptop.createHabit("Move");
    exchange(phone, laptop);
    exchange(laptop, phone);

    for (const db of [phone, laptop]) {
      const state = db.getDay(TODAY);
      expect(state.completed).toEqual([read.id]);
      expect(state.note).toBe("from the laptop");
      expect(state.habits.map((habit) => habit.name)).toEqual(["Read", "Move"]);
    }
  });

  it("lets the later change win and syncs a delete", async () => {
    const phone = fresh().db;
    const laptop = fresh().db;
    const [habit] = phone.createHabit("Read");
    exchange(phone, laptop);

    phone.renameHabit(habit.id, "Walk");
    await new Promise((resolve) => setTimeout(resolve, 2));
    laptop.renameHabit(habit.id, "Run");
    exchange(phone, laptop);
    exchange(laptop, phone);
    expect(phone.listHabits()[0].name).toBe("Run");
    expect(laptop.listHabits()[0].name).toBe("Run");

    phone.toggle(habit.id, TODAY);
    exchange(phone, laptop);
    laptop.toggle(habit.id, TODAY);
    exchange(laptop, phone);
    expect(phone.getDay(TODAY).completed).toEqual([]);
  });

  it("keeps the earliest start date when two new devices merge", () => {
    const first = fresh("2026-12-01").db;
    const second = fresh(TODAY).db;
    exchange(second, first);
    exchange(first, second);
    expect(first.settings().startDate).toBe("2026-12-01");
    expect(second.settings().startDate).toBe("2026-12-01");
  });
});

describe("history reads", () => {
  it("matches the full streak across query windows and stops at a gap", () => {
    const { db } = fresh();
    const [habit] = db.createHabit("Read");
    const ago = (days: number) =>
      new Date(Date.parse(TODAY) - days * 86400000).toISOString().slice(0, 10);
    db.updateSettings({ startDate: ago(80) });
    for (let i = 1; i <= 70; i++) db.toggle(habit.id, ago(i));
    expect(db.getDay(ago(10)).streak).toBe(70);
    expect(db.toggle(habit.id, TODAY).streak).toBe(71);
    expect(db.toggle(habit.id, ago(31)).streak).toBe(31);
    expect(db.bootstrap().today.streak).toBe(db.streak(null).current);
  });

  it("invalidates changed months on local and remote edits and saves a complete v1 copy", () => {
    const { db, storage } = fresh();
    const [habit] = db.createHabit("Walk");
    const old = "2025-01-20";
    db.toggle(habit.id, old);
    db.toggle(habit.id, TODAY);
    expect(db.completionsRange(old, TODAY)).toHaveLength(2);
    const other = new WebBackend(new DocStore(storage), () => TODAY);
    other.toggle(habit.id, old);
    exchange(other, db);
    expect(db.completionsRange(old, TODAY)).toEqual([{ day: TODAY, habitId: habit.id }]);
    db.setNote(TODAY, 'Quotes " and a newline\n');
    const saved = new DocStore(storage);
    expect(saved.shards).toEqual(db.store.shards);
    expect(saved.get("m2025-01", "c", `${habit.id}_${old}`)?.v).toBe(false);
    db.toggle(habit.id, TODAY);
    expect(db.completionsRange(old, TODAY)).toEqual([]);
  });
});
