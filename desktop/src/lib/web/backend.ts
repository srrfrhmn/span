/**
 * The web version of the Rust backend (`src-tauri/src/db.rs`): the same
 * commands, results and error messages, with the data in a `DocStore` in the
 * browser. Keep the two in step.
 */
import type {
  Bootstrap,
  DayState,
  DaySummary,
  Habit,
  HabitMark,
  ImportResult,
  Settings,
  SettingsPatch,
  Stats,
  Step,
  Streak,
  ThemeKey,
} from "../ipc";
import {
  completionKey,
  isObject,
  META,
  monthShard,
  splitCompletionKey,
  type DocStore,
  type HabitData,
  type StepData,
} from "./doc";

export const MAX_HABITS = 10;
export const MAX_STEPS = 10;
const DAY_MS = 86_400_000;
const BAD_DAY = "Use the date format YYYY-MM-DD.";
const NOT_A_BACKUP = "This file is not a span backup.";
const NO_HABIT = "This habit does not exist.";
const TOO_MANY = `You can have a maximum of ${MAX_HABITS} active habits.`;
const LAST_HABIT = "You must have at least one active habit.";
const NO_STEP = "This subtask does not exist.";
const ARCHIVED = "You cannot change an archived habit.";

const fail = (message: string): never => {
  throw new Error(message);
};

const isoOf = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** A day as milliseconds at UTC midnight, so adding days never meets a clock change. Null if it is not a real day. */
function dayTime(value: unknown): number | null {
  const match = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) return null;
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return isoOf(time) === value ? time : null;
}

const parseDay = (value: unknown): number => dayTime(value) ?? fail(BAD_DAY);
const isDay = (value: unknown): value is string => dayTime(value) !== null;

const isTime = (value: unknown): value is string => {
  const match = typeof value === "string" ? /^(\d{1,2}):(\d{1,2})$/.exec(value) : null;
  return match !== null && Number(match[1]) < 24 && Number(match[2]) < 60;
};

const THEMES: readonly ThemeKey[] = ["forest", "ocean", "violet", "ember", "mono", "paper"];
const isTheme = (value: unknown): value is ThemeKey => THEMES.some((theme) => theme === value);

function localToday(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const defaultBirth = (today: string): string =>
  `${String(Number(today.slice(0, 4)) - 30).padStart(4, "0")}-01-01`;

/** The characters of a text as Rust's `chars()` counts them: code points. */
const chars = (text: string): string[] => Array.from(text);
const clip = (text: string, max: number): string => chars(text).slice(0, max).join("");

function cleanName(name: string, kind: "habit" | "subtask" = "habit"): string {
  const clean = name.trim();
  if (!clean) fail(`Enter a ${kind} name.`);
  if (chars(clean).length > 80) fail(`A ${kind} name can have a maximum of 80 characters.`);
  return clean;
}

/** The shard of each month from the month of `start` to the month of `end`. */
function monthsBetween(start: number, end: number): string[] {
  const first = new Date(start);
  const shards: string[] = [];
  for (
    let month = first.getUTCMonth();
    Date.UTC(first.getUTCFullYear(), month, 1) <= end;
    month += 1
  ) {
    shards.push(monthShard(isoOf(Date.UTC(first.getUTCFullYear(), month, 1))));
  }
  return shards;
}

/** The day a life of `lifespan` years from `birthDate` ends. Born on 29 February: the 28th in a year with no 29th. */
function lifeEnd(birthDate: string, lifespan: number): number {
  const birth = new Date(parseDay(birthDate));
  const year = birth.getUTCFullYear() + lifespan;
  const end = Date.UTC(year, birth.getUTCMonth(), birth.getUTCDate());
  return new Date(end).getUTCDate() === birth.getUTCDate()
    ? end
    : Date.UTC(year, birth.getUTCMonth(), 28);
}

/** The longest run of days from `from` to `to` for which `done` is true. */
function longestRun(from: number, to: number, done: (time: number) => boolean): number {
  let best = 0;
  let run = 0;
  for (let time = from; time <= to; time += DAY_MS) {
    run = done(time) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

/**
 * Each setting: its key in storage and in backups, how to read a stored value
 * (a bad or missing value gives the default), and the error for a bad change.
 * A change is good when reading it gives the same value back.
 */
interface SettingSpec<T> {
  key: string;
  read: (value: unknown, today: string) => T;
  error: string;
}

const flag = (key: string, fallback: boolean): SettingSpec<boolean> => ({
  key,
  read: (value) => (typeof value === "boolean" ? value : fallback),
  error: "This setting must be on or off.",
});

const SETTINGS: { [K in keyof Settings]: SettingSpec<Settings[K]> } = {
  theme: {
    key: "theme",
    read: (value) => (isTheme(value) ? value : "forest"),
    error: "This theme does not exist.",
  },
  startDate: {
    key: "start_date",
    read: (value, today) => (isDay(value) ? value : today),
    error: BAD_DAY,
  },
  birthDate: {
    key: "birth_date",
    read: (value, today) => (isDay(value) ? value : defaultBirth(today)),
    error: BAD_DAY,
  },
  lifespan: {
    key: "lifespan",
    read: (value) =>
      typeof value === "number" && Number.isInteger(value) ? Math.min(150, Math.max(1, value)) : 85,
    error: "The expected age must be between 1 and 150.",
  },
  weekStart: {
    key: "week_start",
    read: (value) => (value === 0 ? 0 : 1),
    error: "The week must start on Sunday or Monday.",
  },
  reduceMotion: flag("reduce_motion", false),
  reminderEnabled: flag("reminder_enabled", false),
  reminderTime: {
    key: "reminder_time",
    read: (value) => (isTime(value) ? value : "20:00"),
    error: "Use the time format HH:MM.",
  },
  minimizeToTray: flag("minimize_to_tray", true),
  launchAtLogin: flag("launch_at_login", false),
  onboarded: flag("onboarded", false),
};
const SETTING_NAMES = Object.keys(SETTINGS) as (keyof Settings)[];
const IMPORTED_SETTINGS = new Set([
  ...SETTING_NAMES.map((name) => SETTINGS[name].key),
  "legacy_imported_at",
]);

export class WebBackend {
  constructor(
    readonly store: DocStore,
    private today: () => string = localToday,
  ) {
    this.seedDefaults();
  }

  // ---------------------------------------------------------------- reading

  private setting(key: string): unknown {
    return this.store.get(META, "settings", key)?.v ?? null;
  }

  /**
   * The start and birth dates depend on the first day the app opened, so they
   * are saved then, with the lowest stamp: a value from any other copy of the
   * data wins over them when the two merge.
   */
  private seedDefaults(): void {
    const today = this.today();
    for (const [key, value] of [
      ["start_date", today],
      ["birth_date", defaultBirth(today)],
    ] as const) {
      const rec = this.store.get(META, "settings", key);
      if (!rec) this.store.put(META, "settings", key, value, 1);
      else if (rec.v === null) this.store.put(META, "settings", key, value);
    }
    this.store.commit();
  }

  /** All habits: active ones first, each group in list order, each with its subtasks. */
  private allHabits(): Habit[] {
    const steps = new Map<number, Step[]>();
    for (const { habitId, ...step } of this.allSteps()) {
      const list = steps.get(habitId) ?? [];
      list.push(step);
      steps.set(habitId, list);
    }
    const habits: Habit[] = [];
    for (const [key, rec] of Object.entries(this.store.section(META, "habits"))) {
      const data = rec.v as HabitData | null;
      if (!data) continue;
      const id = Number(key);
      habits.push({
        id,
        name: data.name,
        position: data.position,
        archived: data.archived,
        archivedOn: data.archivedOn ?? null,
        steps: steps.get(id) ?? [],
      });
    }
    return habits.sort(
      (a, b) => Number(a.archived) - Number(b.archived) || a.position - b.position || a.id - b.id,
    );
  }

  /** All subtasks, in list order. */
  private allSteps(): (Step & { habitId: number })[] {
    const steps: (Step & { habitId: number })[] = [];
    for (const [key, rec] of Object.entries(this.store.section(META, "s"))) {
      const data = rec.v as StepData | null;
      if (data) steps.push({ id: Number(key), ...data });
    }
    return steps.sort((a, b) => a.position - b.position || a.id - b.id);
  }

  private stepIds(habitId: number): number[] {
    return this.allSteps()
      .filter((step) => step.habitId === habitId)
      .map((step) => step.id);
  }

  private isCheckedIn(habitId: number, day: string): boolean {
    return this.store.get(monthShard(day), "c", completionKey(habitId, day))?.v === true;
  }

  private isTicked(stepId: number, day: string): boolean {
    return this.store.get(monthShard(day), "sc", completionKey(stepId, day))?.v === true;
  }

  /** The ticked subtasks of a habit on a day. All of them, if the habit is checked in. */
  private tickedSteps(habitId: number, day: string): number[] {
    const steps = this.stepIds(habitId);
    return this.isCheckedIn(habitId, day) ? steps : steps.filter((id) => this.isTicked(id, day));
  }

  /** Saves the ticked subtasks of a habit on a day. The habit is checked in when all are ticked, and only then. */
  private setTicked(habitId: number, day: string, ticked: number[]): void {
    const shard = monthShard(day);
    const steps = this.stepIds(habitId);
    for (const id of steps) {
      const tick = ticked.includes(id);
      if (tick !== this.isTicked(id, day))
        this.store.put(shard, "sc", completionKey(id, day), tick);
    }
    const all = steps.length > 0 && steps.every((id) => ticked.includes(id));
    if (all === this.isCheckedIn(habitId, day)) return;
    if (all && this.targetFor(day) === null)
      this.store.put(shard, "t", day, this.listHabits().length);
    this.store.put(shard, "c", completionKey(habitId, day), all);
  }

  /** The habit that owns a subtask. Fails if the subtask does not exist or the habit is archived. */
  private activeStepHabit(stepId: number): number {
    const step = this.allSteps().find((entry) => entry.id === stepId);
    const habit = step ? this.habit(step.habitId) : undefined;
    if (!habit) return fail(NO_STEP);
    if (habit.archived) fail(ARCHIVED);
    return habit.id;
  }

  private habit(id: number): Habit | undefined {
    return this.allHabits().find((habit) => habit.id === id);
  }

  private targetFor(day: string): number | null {
    const value = this.store.get(monthShard(day), "t", day)?.v;
    return typeof value === "number" ? value : null;
  }

  private noteFor(day: string): string | null {
    const value = this.store.get(monthShard(day), "n", day)?.v;
    return typeof value === "string" ? value : null;
  }

  /** Each check-in (`c`) or ticked subtask (`sc`) in the given shards, with the record key. */
  private *checkIns(
    shards: Iterable<string>,
    section: "c" | "sc" = "c",
  ): Generator<HabitMark & { shard: string; key: string }> {
    for (const shard of shards) {
      for (const [key, rec] of Object.entries(this.store.section(shard, section))) {
        const mark = rec.v === true ? splitCompletionKey(key) : null;
        if (mark) yield { ...mark, shard, key };
      }
    }
  }

  // Cache raw check-ins only. Archive dates and deletions are applied at read time.
  private months = new Map<string, { revision: number; marks: HabitMark[] }>();

  private monthMarks(shard: string): HabitMark[] {
    const revision = this.store.revision(shard);
    const cached = this.months.get(shard);
    if (cached?.revision === revision) return cached.marks;
    const marks: HabitMark[] = [];
    for (const [key, rec] of Object.entries(this.store.section(shard, "c"))) {
      const mark = rec.v === true ? splitCompletionKey(key) : null;
      if (mark) marks.push(mark);
    }
    marks.sort((a, b) => (a.day === b.day ? a.habitId - b.habitId : a.day < b.day ? -1 : 1));
    if (marks.length) this.months.set(shard, { revision, marks });
    else this.months.delete(shard);
    return marks;
  }

  private marks(from: number, to: number, counted = false): HabitMark[] {
    const first = isoOf(from);
    const last = isoOf(to);
    const habits = new Map(this.allHabits().map((habit) => [habit.id, habit]));
    const result: HabitMark[] = [];
    for (const shard of monthsBetween(from, to)) {
      for (const mark of this.monthMarks(shard)) {
        if (mark.day < first || mark.day > last) continue;
        const habit = habits.get(mark.habitId);
        if (!habit) continue;
        if (counted && habit.archived && habit.archivedOn !== null && mark.day >= habit.archivedOn)
          continue;
        result.push(mark);
      }
    }
    return result;
  }

  private summaryMaps(
    from: number,
    to: number,
  ): { counts: Map<string, number>; targets: Map<string, number> } {
    const counts = new Map<string, number>();
    for (const { day } of this.marks(from, to, true)) counts.set(day, (counts.get(day) ?? 0) + 1);
    const targets = new Map<string, number>();
    const [first, last] = [isoOf(from), isoOf(to)];
    for (const shard of monthsBetween(from, to)) {
      for (const [day, rec] of Object.entries(this.store.section(shard, "t"))) {
        if (typeof rec.v === "number" && day >= first && day <= last) targets.set(day, rec.v);
      }
    }
    return { counts, targets };
  }

  // Bootstrap and check-ins need only the current run. Stop at the first
  // incomplete past day, reading a small window even with years of history.
  private currentStreak(active: number): number {
    if (!active) return 0;
    const today = this.today();
    const start = parseDay(SETTINGS.startDate.read(this.setting(SETTINGS.startDate.key), today));
    const through = parseDay(today);
    let current = 0;
    for (let end = through; end >= start; end -= 31 * DAY_MS) {
      const first = Math.max(start, end - 30 * DAY_MS);
      const { counts, targets } = this.summaryMaps(first, end);
      for (let time = end; time >= first; time -= DAY_MS) {
        const day = isoOf(time);
        if ((counts.get(day) ?? 0) >= (targets.get(day) ?? active)) current++;
        else if (time !== through) return current;
      }
    }
    return current;
  }

  private streaks(through: number, active: number): Streak {
    const start = parseDay(this.settings().startDate);
    if (active === 0 || start > through) return { current: 0, best: 0 };
    const { counts, targets } = this.summaryMaps(start, through);
    const done = (time: number): boolean => {
      const day = isoOf(time);
      return (counts.get(day) ?? 0) >= (targets.get(day) ?? active);
    };
    let current = 0;
    for (
      let time = done(through) ? through : through - DAY_MS;
      time >= start && done(time);
      time -= DAY_MS
    ) {
      current += 1;
    }
    return { current, best: longestRun(start, through, done) };
  }

  // --------------------------------------------------------------- commands

  bootstrap(): Bootstrap {
    return {
      settings: this.settings(),
      today: this.getDay(this.today()),
      legacyAvailable: false,
      dataDir: "",
      platform: "web",
      desktop: false,
    };
  }

  settings(): Settings {
    const today = this.today();
    const read = <K extends keyof Settings>(name: K): Settings[K] =>
      SETTINGS[name].read(this.setting(SETTINGS[name].key), today);
    return {
      theme: read("theme"),
      startDate: read("startDate"),
      birthDate: read("birthDate"),
      lifespan: read("lifespan"),
      weekStart: read("weekStart"),
      reduceMotion: read("reduceMotion"),
      reminderEnabled: read("reminderEnabled"),
      reminderTime: read("reminderTime"),
      minimizeToTray: read("minimizeToTray"),
      launchAtLogin: read("launchAtLogin"),
      onboarded: read("onboarded"),
    };
  }

  getDay(day: string): DayState {
    const time = parseDay(day);
    const habits = this.listHabits();
    return {
      day,
      habits,
      completed: this.marks(time, time, true)
        .map((mark) => mark.habitId)
        .sort((a, b) => a - b),
      checkedSteps: habits
        .flatMap((habit) => (habit.steps.length ? this.tickedSteps(habit.id, day) : []))
        .sort((a, b) => a - b),
      target: this.targetFor(day) ?? habits.length,
      note: this.noteFor(day),
      streak: this.currentStreak(habits.length),
    };
  }

  toggle(habitId: number, day: string): DayState {
    if (parseDay(day) > parseDay(this.today())) fail("You cannot change a future day.");
    const habit = this.habit(habitId) ?? fail(NO_HABIT);
    if (habit.archived) fail(ARCHIVED);
    if (habit.steps.length) fail("To check in this habit, complete all of its subtasks.");
    const shard = monthShard(day);
    const key = completionKey(habitId, day);
    const checked = this.store.get(shard, "c", key)?.v === true;
    if (!checked && this.targetFor(day) === null)
      this.store.put(shard, "t", day, this.listHabits().length);
    this.store.put(shard, "c", key, !checked);
    this.store.commit();
    return this.getDay(day);
  }

  /** Ticks or unticks a subtask. Ticking the last open subtask checks in its habit, and unticking one removes the check-in. */
  toggleStep(stepId: number, day: string): DayState {
    if (parseDay(day) > parseDay(this.today())) fail("You cannot change a future day.");
    const habitId = this.activeStepHabit(stepId);
    const ticked = this.tickedSteps(habitId, day);
    this.setTicked(
      habitId,
      day,
      ticked.includes(stepId) ? ticked.filter((id) => id !== stepId) : [...ticked, stepId],
    );
    this.store.commit();
    return this.getDay(day);
  }

  /** Adds a subtask to the end of a habit's list. If the habit is checked in today, the new subtask is open, so the check-in is removed. */
  addStep(habitId: number, name: string): Habit[] {
    const clean = cleanName(name, "subtask");
    const habit = this.habit(habitId) ?? fail(NO_HABIT);
    if (habit.archived) fail(ARCHIVED);
    if (habit.steps.length >= MAX_STEPS)
      fail(`A habit can have a maximum of ${String(MAX_STEPS)} subtasks.`);
    const today = this.today();
    const ticked = this.tickedSteps(habitId, today);
    const position = Math.max(-1, ...habit.steps.map((step) => step.position)) + 1;
    this.putStep(this.newId("s"), { habitId, name: clean, position });
    this.setTicked(habitId, today, ticked);
    return this.saveHabits(false);
  }

  renameStep(id: number, name: string): Habit[] {
    const clean = cleanName(name, "subtask");
    const habitId = this.activeStepHabit(id);
    const step = this.allSteps().find((entry) => entry.id === id) ?? fail(NO_STEP);
    this.putStep(id, { habitId, name: clean, position: step.position });
    return this.saveHabits(false);
  }

  /** Deletes a subtask. If the other subtasks are all ticked today, the habit is checked in today. Earlier days do not change. */
  deleteStep(id: number): Habit[] {
    const habitId = this.activeStepHabit(id);
    const today = this.today();
    const ticked = this.tickedSteps(habitId, today);
    this.deleteSteps([id]);
    if (this.stepIds(habitId).length) this.setTicked(habitId, today, ticked);
    return this.saveHabits(false);
  }

  /** Deletes subtasks and their ticks, as the database does. */
  private deleteSteps(ids: number[]): void {
    for (const id of ids) this.store.put(META, "s", String(id), null);
    for (const tick of this.checkIns(Object.keys(this.store.shards), "sc")) {
      if (ids.includes(tick.habitId)) this.store.put(tick.shard, "sc", tick.key, false);
    }
  }

  private putHabit({ id, name, position, archived, archivedOn }: Habit): void {
    const data: HabitData = { name, position, archived, archivedOn };
    this.store.put(META, "habits", String(id), data);
  }

  private putStep(id: number, data: StepData): void {
    this.store.put(META, "s", String(id), data);
  }

  /** A random ID, so two browsers that add a habit or a subtask at the same time do not collide. */
  private newId(section: string): number {
    let id: number;
    do id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    while (this.store.get(META, section, String(id)));
    return id;
  }

  private nextPosition(): number {
    return Math.max(-1, ...this.allHabits().map((habit) => habit.position)) + 1;
  }

  /** Saves a change to the habits and returns the active ones. A change in their number also sets today's target. */
  private saveHabits(retarget: boolean): Habit[] {
    if (retarget) {
      const today = this.today();
      this.store.put(monthShard(today), "t", today, this.listHabits().length);
    }
    this.store.commit();
    return this.listHabits();
  }

  createHabit(name: string): Habit[] {
    const clean = cleanName(name);
    if (this.listHabits().length >= MAX_HABITS) fail(TOO_MANY);
    this.putHabit({
      id: this.newId("habits"),
      name: clean,
      position: this.nextPosition(),
      archived: false,
      archivedOn: null,
      steps: [],
    });
    return this.saveHabits(true);
  }

  renameHabit(id: number, name: string): Habit[] {
    const clean = cleanName(name);
    const habit = this.listHabits().find((entry) => entry.id === id) ?? fail(NO_HABIT);
    this.putHabit({ ...habit, name: clean });
    return this.saveHabits(false);
  }

  reorderHabits(ids: number[]): Habit[] {
    const active = new Map(this.listHabits().map((habit) => [habit.id, habit]));
    if (
      ids.length !== active.size ||
      new Set(ids).size !== ids.length ||
      !ids.every((id) => active.has(id))
    ) {
      fail("The habit list changed. Try again.");
    }
    ids.forEach((id, position) => {
      const habit = active.get(id);
      if (habit && habit.position !== position) this.putHabit({ ...habit, position });
    });
    return this.saveHabits(false);
  }

  archiveHabit(id: number): Habit[] {
    const habit = this.habit(id) ?? fail(NO_HABIT);
    if (habit.archived) fail("This habit is already archived.");
    if (this.listHabits().length <= 1) fail(LAST_HABIT);
    this.putHabit({ ...habit, archived: true, archivedOn: this.today() });
    return this.saveHabits(true);
  }

  restoreHabit(id: number): Habit[] {
    if (this.listHabits().length >= MAX_HABITS) fail(TOO_MANY);
    const habit =
      this.listArchivedHabits().find((entry) => entry.id === id) ??
      fail("This habit is already active.");
    this.putHabit({ ...habit, archived: false, archivedOn: null, position: this.nextPosition() });
    return this.saveHabits(true);
  }

  deleteHabit(id: number): Habit[] {
    const habit = this.habit(id) ?? fail(NO_HABIT);
    if (!habit.archived && this.listHabits().length <= 1) fail(LAST_HABIT);
    this.store.put(META, "habits", String(id), null);
    // Delete the habit's check-ins and subtasks too, as the database does.
    for (const mark of this.checkIns(Object.keys(this.store.shards))) {
      if (mark.habitId === id) this.store.put(mark.shard, "c", mark.key, false);
    }
    this.deleteSteps(habit.steps.map((step) => step.id));
    return this.saveHabits(true);
  }

  listHabits(): Habit[] {
    return this.allHabits().filter((habit) => !habit.archived);
  }

  listArchivedHabits(): Habit[] {
    return this.allHabits().filter((habit) => habit.archived);
  }

  rangeSummary(start: string, end: string): DaySummary[] {
    const from = parseDay(start);
    const to = parseDay(end);
    if (to < from) return [];
    if ((to - from) / DAY_MS > 366 * 200) fail("The date range is too large.");
    const { counts, targets } = this.summaryMaps(from, to);
    return [...new Set([...counts.keys(), ...targets.keys()])]
      .sort()
      .map((day) => ({ day, count: counts.get(day) ?? 0, target: targets.get(day) ?? null }));
  }

  completionsRange(start: string, end: string): HabitMark[] {
    const from = parseDay(start);
    const to = parseDay(end);
    if (to < from) return [];
    return this.marks(from, to).map(({ habitId, day }) => ({ habitId, day }));
  }

  stats(start: string, end: string): Stats {
    const from = parseDay(start);
    const to = parseDay(end);
    if (to < from)
      return { days: 0, perfectDays: 0, activeDays: 0, rate: 0, bestStreak: 0, perHabit: [] };
    const days = (to - from) / DAY_MS + 1;
    const active = this.listHabits();
    const { counts, targets } = this.summaryMaps(from, to);
    let perfectDays = 0;
    let activeDays = 0;
    let run = 0;
    let bestStreak = 0;
    for (let time = from; time <= to; time += DAY_MS) {
      const day = isoOf(time);
      const count = counts.get(day) ?? 0;
      const target = targets.get(day) ?? active.length;
      if (count > 0) activeDays++;
      if (target > 0 && count >= target) {
        perfectDays++;
        bestStreak = Math.max(bestStreak, ++run);
      } else run = 0;
    }

    // Active habits first, then archived ones that have check-ins in the range.
    const tally = new Map(active.map((habit) => [habit.id, 0]));
    for (const { habitId } of this.marks(from, to))
      tally.set(habitId, (tally.get(habitId) ?? 0) + 1);
    const names = new Map(this.allHabits().map((habit) => [habit.id, habit.name]));
    return {
      days,
      perfectDays,
      activeDays,
      rate: perfectDays / days,
      bestStreak,
      perHabit: [...tally].map(([habitId, completions]) => ({
        habitId,
        name: names.get(habitId) ?? "",
        completions,
        rate: completions / days,
      })),
    };
  }

  streak(through: string | null): Streak {
    return this.streaks(parseDay(through ?? this.today()), this.listHabits().length);
  }

  getNote(day: string): string | null {
    parseDay(day);
    return this.noteFor(day);
  }

  setNote(day: string, body: string): string | null {
    parseDay(day);
    const clean = body.trim();
    if (chars(clean).length > 5000) fail("A note can have a maximum of 5000 characters.");
    if (clean || this.noteFor(day) !== null)
      this.store.put(monthShard(day), "n", day, clean || null);
    this.store.commit();
    return clean || null;
  }

  updateSettings(patch: SettingsPatch): Settings {
    const today = this.today();
    const values: [string, unknown][] = [];
    for (const name of SETTING_NAMES) {
      const value = patch[name];
      if (value === undefined) continue;
      const spec = SETTINGS[name];
      if (spec.read(value, today) !== value) fail(spec.error);
      if (name === "birthDate" && parseDay(value) >= parseDay(today))
        fail("The birth date must be in the past.");
      values.push([spec.key, value]);
    }

    // Only a change to the birth date or lifespan is checked against today.
    if (patch.birthDate !== undefined || patch.lifespan !== undefined) {
      const { birthDate, lifespan } = { ...this.settings(), ...patch };
      if (lifeEnd(birthDate, lifespan) <= parseDay(today))
        fail("The expected age must be more than your current age.");
    }

    for (const [key, value] of values) this.store.put(META, "settings", key, value);
    this.store.commit();
    return this.settings();
  }

  // ---------------------------------------------------------- export, import

  /** A backup in the same format as the desktop app's. */
  exportJson(): string {
    const current = this.settings();
    const settings: Record<string, unknown> = {};
    for (const name of SETTING_NAMES) settings[SETTINGS[name].key] = current[name];
    const legacy = this.setting("legacy_imported_at");
    if (legacy !== null) settings.legacy_imported_at = legacy;

    const shards = Object.keys(this.store.shards).filter((id) => id !== META);
    const records = (section: string): [string, unknown][] =>
      shards.flatMap((id) =>
        Object.entries(this.store.section(id, section)).map(([day, rec]): [string, unknown] => [
          day,
          rec.v,
        ]),
      );
    const byDay = (a: { day: string }, b: { day: string }): number => a.day.localeCompare(b.day);
    const known = new Set(this.allHabits().map((habit) => habit.id));
    const knownSteps = new Set(this.allSteps().map((step) => step.id));

    const bundle = {
      version: 1,
      exportedAt: new Date().toISOString(),
      app: "span",
      settings,
      habits: this.allHabits(),
      completions: [...this.checkIns(shards)]
        .filter((mark) => known.has(mark.habitId))
        .map(({ habitId, day }) => ({ habitId, day }))
        .sort((a, b) => byDay(a, b) || a.habitId - b.habitId),
      stepChecks: [...this.checkIns(shards, "sc")]
        .filter((tick) => knownSteps.has(tick.habitId))
        .map(({ habitId, day }) => ({ stepId: habitId, day }))
        .sort((a, b) => byDay(a, b) || a.stepId - b.stepId),
      targets: records("t")
        .flatMap(([day, total]) => (typeof total === "number" ? [{ day, total }] : []))
        .sort(byDay),
      notes: records("n")
        .flatMap(([day, body]) => (typeof body === "string" ? [{ day, body }] : []))
        .sort(byDay),
    };
    return JSON.stringify(bundle, null, 2);
  }

  /** Replaces all data with a backup. A bad file leaves the data as it was. */
  /** Deletes each record. A check-in or a ticked subtask is deleted with `false`, other values with `null`. */
  private clearAll(): void {
    for (const [shard, sections] of Object.entries(this.store.shards)) {
      for (const [section, records] of Object.entries(sections)) {
        const empty = section === "c" || section === "sc" ? false : null;
        for (const [key, rec] of Object.entries(records)) {
          if (rec.v !== empty) this.store.put(shard, section, key, empty);
        }
      }
    }
  }

  importJson(text: string): ImportResult {
    const backup = parseBackup(text);
    // Replace everything: clear each record that is here now, then write the
    // backup. The later stamps make the backup win in every other copy too.
    this.clearAll();
    for (const habit of backup.habits) {
      this.putHabit(habit);
      for (const { id, name, position } of habit.steps)
        this.putStep(id, { habitId: habit.id, name, position });
    }
    for (const { habitId, day } of backup.completions)
      this.store.put(monthShard(day), "c", completionKey(habitId, day), true);
    for (const { stepId, day } of backup.stepChecks)
      this.store.put(monthShard(day), "sc", completionKey(stepId, day), true);
    for (const { day, total } of backup.targets) this.store.put(monthShard(day), "t", day, total);
    for (const { day, body } of backup.notes) this.store.put(monthShard(day), "n", day, body);
    for (const [key, value] of backup.settings) this.store.put(META, "settings", key, value);
    this.store.put(META, "settings", "onboarded", true);
    this.store.commit();
    this.seedDefaults();
    return {
      habits: backup.habits.length,
      completions: backup.completions.length,
      days: backup.targets.length,
      notes: backup.notes.length,
    };
  }
}

// ------------------------------------------------------------ backup files

interface Backup {
  habits: Habit[];
  completions: HabitMark[];
  stepChecks: { stepId: number; day: string }[];
  targets: { day: string; total: number }[];
  notes: { day: string; body: string }[];
  settings: [string, unknown][];
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return fail(NOT_A_BACKUP);
  }
}

const list = (value: unknown): unknown[] =>
  Array.isArray(value) ? (value as unknown[]) : fail(NOT_A_BACKUP);

/** Reads a backup file and drops the entries that are not good. Throws if the file is not a backup. */
function parseBackup(text: string): Backup {
  const raw = parseJson(text);
  if (!isObject(raw) || typeof raw.version !== "number" || !isObject(raw.settings))
    return fail(NOT_A_BACKUP);
  const [habits, completions, targets, notes] = [
    raw.habits,
    raw.completions,
    raw.targets,
    raw.notes,
  ].map(list);
  if (raw.version !== 1)
    fail("A newer version of span made this backup. Update span and try again.");

  // Backups made before subtasks existed have no `stepChecks`.
  const stepChecks = raw.stepChecks === undefined ? [] : list(raw.stepChecks);

  const ids = new Set<number>();
  const stepIds = new Set<number>();
  const parsed: Habit[] = [];
  for (const entry of habits) {
    const habit = parseHabit(entry);
    if (!habit) continue;
    if (ids.has(habit.id)) fail("This backup contains the same habit two times.");
    ids.add(habit.id);
    for (const step of habit.steps) {
      if (stepIds.has(step.id)) fail("This backup contains the same subtask two times.");
      stepIds.add(step.id);
    }
    parsed.push(habit);
  }
  return {
    habits: parsed,
    completions: completions
      .filter(isObject)
      .flatMap(({ habitId, day }) =>
        typeof habitId === "number" && ids.has(habitId) && isDay(day) ? [{ habitId, day }] : [],
      ),
    stepChecks: stepChecks
      .filter(isObject)
      .flatMap(({ stepId, day }) =>
        typeof stepId === "number" && stepIds.has(stepId) && isDay(day) ? [{ stepId, day }] : [],
      ),
    targets: targets
      .filter(isObject)
      .flatMap(({ day, total }) =>
        typeof total === "number" && Number.isInteger(total) && total >= 0 && isDay(day)
          ? [{ day, total }]
          : [],
      ),
    notes: notes.filter(isObject).flatMap(({ day, body }) => {
      const clean = typeof body === "string" ? clip(body.trim(), 5000) : "";
      return clean && isDay(day) ? [{ day, body: clean }] : [];
    }),
    settings: Object.entries(raw.settings).filter(([key]) => IMPORTED_SETTINGS.has(key)),
  };
}

/** One habit of a backup, or null if it has no name. */
function parseHabit(entry: unknown): Habit | null {
  if (!isObject(entry) || typeof entry.id !== "number" || !Number.isSafeInteger(entry.id))
    return fail(NOT_A_BACKUP);
  const { id, name, position, archived, archivedOn, steps } = entry;
  const clean = typeof name === "string" ? name.trim() : "";
  if (!clean) return null;
  return {
    id,
    name: clip(clean, 80),
    position: numberOr0(position),
    archived: Boolean(archived),
    archivedOn: isDay(archivedOn) ? archivedOn : null,
    // Backups made before subtasks existed have no `steps`.
    steps: (steps === undefined ? [] : list(steps))
      .map(parseStep)
      .filter((step): step is Step => step !== null)
      .slice(0, MAX_STEPS),
  };
}

const numberOr0 = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

/** One subtask of a backup, or null if it has no name. */
function parseStep(entry: unknown): Step | null {
  if (!isObject(entry) || typeof entry.id !== "number" || !Number.isSafeInteger(entry.id))
    return fail(NOT_A_BACKUP);
  const clean = typeof entry.name === "string" ? entry.name.trim() : "";
  return clean
    ? { id: entry.id, name: clip(clean, 80), position: numberOr0(entry.position) }
    : null;
}
