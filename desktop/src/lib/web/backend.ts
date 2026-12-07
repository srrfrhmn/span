/**
 * The web version of the Rust backend (`src-tauri/src/db.rs`). It answers the
 * same commands with the same results and the same error messages, but keeps
 * the data in a `DocStore` in the browser. Keep the two in step.
 */
import type {
  Bootstrap,
  DayState,
  DaySummary,
  Habit,
  HabitMark,
  HabitStat,
  ImportResult,
  Settings,
  SettingsPatch,
  Stats,
  Streak,
} from "../ipc";
import {
  completionKey,
  DocStore,
  META,
  monthShard,
  splitCompletionKey,
  type HabitData,
} from "./doc";

export const MAX_HABITS = 10;
const THEMES = ["forest", "ocean", "violet", "ember", "mono", "paper"];
const SETTING_KEYS = [
  "theme",
  "start_date",
  "birth_date",
  "lifespan",
  "week_start",
  "reduce_motion",
  "reminder_enabled",
  "reminder_time",
  "minimize_to_tray",
  "launch_at_login",
  "onboarded",
  "legacy_imported_at",
];

const DAY_MS = 86_400_000;
const fail = (message: string): never => {
  throw new Error(message);
};

/** A day as milliseconds at UTC midnight, so adding days never meets a clock change. */
function parseDay(value: unknown): number {
  const match = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) return fail("Use the date format YYYY-MM-DD.");
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (isoOf(time) !== value) fail("Use the date format YYYY-MM-DD.");
  return time;
}

const isDay = (value: unknown): value is string => {
  try {
    parseDay(value);
    return true;
  } catch {
    return false;
  }
};

const isoOf = (time: number): string => new Date(time).toISOString().slice(0, 10);

function localToday(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function parseTime(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const match = /^(\d{1,2}):(\d{1,2})$/.exec(value);
  return !!match && Number(match[1]) < 24 && Number(match[2]) < 60;
}

function defaultBirth(today: string): string {
  return `${String(Number(today.slice(0, 4)) - 30).padStart(4, "0")}-01-01`;
}

function cleanName(name: string): string {
  const clean = name.trim();
  if (!clean) fail("Enter a habit name.");
  if ([...clean].length > 80) fail("A habit name can have a maximum of 80 characters.");
  return clean;
}

/** Each shard key from the month of `start` to the month of `end`. */
function monthsBetween(start: number, end: number): string[] {
  const out: string[] = [];
  const first = new Date(start);
  let year = first.getUTCFullYear();
  let month = first.getUTCMonth();
  const last = new Date(end);
  while (year < last.getUTCFullYear() || (year === last.getUTCFullYear() && month <= last.getUTCMonth())) {
    out.push(monthShard(isoOf(Date.UTC(year, month, 1))));
    month += 1;
    if (month === 12) {
      month = 0;
      year += 1;
    }
  }
  return out;
}

export interface ExportBundle {
  version: number;
  exportedAt: string;
  app: string;
  settings: Record<string, unknown>;
  habits: Habit[];
  completions: { habitId: number; day: string }[];
  targets: { day: string; total: number }[];
  notes: { day: string; body: string }[];
}

export class WebBackend {
  constructor(
    readonly store: DocStore,
    private today: () => string = localToday,
  ) {
    this.seedDefaults();
  }

  // ------------------------------------------------------------ reading

  private setting(key: string): unknown {
    const value = this.store.get(META, "settings", key)?.v;
    return value === undefined ? null : value;
  }

  /**
   * The start and birth dates depend on the first day the app opened, so they
   * are saved then. They get the lowest stamp: a value from any other copy of
   * the data wins over them when the two merge.
   */
  private seedDefaults(): void {
    const today = this.today();
    const seeds: [string, string][] = [
      ["start_date", today],
      ["birth_date", defaultBirth(today)],
    ];
    for (const [key, value] of seeds) {
      const rec = this.store.get(META, "settings", key);
      if (!rec) this.store.put(META, "settings", key, value, 1);
      else if (rec.v === null) this.store.put(META, "settings", key, value);
    }
    this.store.commit();
  }

  private allHabits(): Habit[] {
    const habits: Habit[] = [];
    for (const [key, rec] of Object.entries(this.store.section(META, "habits"))) {
      const data = rec.v as HabitData | null;
      if (!data) continue;
      habits.push({
        id: Number(key),
        name: data.name,
        position: data.position,
        archived: data.archived,
        archivedOn: data.archivedOn ?? null,
      });
    }
    return habits.sort(
      (a, b) => Number(a.archived) - Number(b.archived) || a.position - b.position || a.id - b.id,
    );
  }

  private habit(id: number): Habit | undefined {
    return this.allHabits().find((habit) => habit.id === id);
  }

  private activeHabits(): Habit[] {
    return this.allHabits().filter((habit) => !habit.archived);
  }

  /** A check-in counts toward its day unless the habit was archived on or before that day. */
  private counted(habit: Habit | undefined, day: string): boolean {
    if (!habit) return false;
    return !habit.archived || habit.archivedOn === null || day < habit.archivedOn;
  }

  private targetFor(day: string): number | null {
    const value = this.store.get<number | null>(monthShard(day), "t", day)?.v;
    return typeof value === "number" ? value : null;
  }

  private completedIds(day: string): number[] {
    const habits = new Map(this.allHabits().map((habit) => [habit.id, habit]));
    const ids: number[] = [];
    for (const [key, rec] of Object.entries(this.store.section(monthShard(day), "c"))) {
      const parsed = splitCompletionKey(key);
      if (!rec.v || !parsed || parsed.day !== day) continue;
      if (this.counted(habits.get(parsed.habitId), day)) ids.push(parsed.habitId);
    }
    return ids.sort((a, b) => a - b);
  }

  private noteFor(day: string): string | null {
    const value = this.store.get<string | null>(monthShard(day), "n", day)?.v;
    return typeof value === "string" ? value : null;
  }

  private summaryMaps(start: number, end: number) {
    const from = isoOf(start);
    const to = isoOf(end);
    const habits = new Map(this.allHabits().map((habit) => [habit.id, habit]));
    const counts = new Map<string, number>();
    const targets = new Map<string, number>();
    for (const shard of monthsBetween(start, end)) {
      for (const [key, rec] of Object.entries(this.store.section(shard, "c"))) {
        const parsed = splitCompletionKey(key);
        if (!rec.v || !parsed || parsed.day < from || parsed.day > to) continue;
        if (!this.counted(habits.get(parsed.habitId), parsed.day)) continue;
        counts.set(parsed.day, (counts.get(parsed.day) ?? 0) + 1);
      }
      for (const [day, rec] of Object.entries(this.store.section(shard, "t"))) {
        if (typeof rec.v === "number" && day >= from && day <= to) targets.set(day, rec.v);
      }
    }
    return { counts, targets };
  }

  private streaks(through: number, active: number): Streak {
    if (active === 0) return { current: 0, best: 0 };
    const startValue = this.settings().startDate;
    const start = isDay(startValue) ? parseDay(startValue) : through;
    if (start > through) return { current: 0, best: 0 };
    const { counts, targets } = this.summaryMaps(start, through);
    const done = (time: number) => {
      const day = isoOf(time);
      return (counts.get(day) ?? 0) >= (targets.get(day) ?? active);
    };

    let cursor = through;
    if (!done(cursor)) cursor -= DAY_MS;
    let current = 0;
    while (cursor >= start && done(cursor)) {
      current += 1;
      cursor -= DAY_MS;
    }

    let best = 0;
    let run = 0;
    for (let day = start; day <= through; day += DAY_MS) {
      if (done(day)) {
        run += 1;
        best = Math.max(best, run);
      } else {
        run = 0;
      }
    }
    return { current, best };
  }

  // ----------------------------------------------------------- commands

  bootstrap(): Bootstrap {
    const habits = this.activeHabits();
    return {
      settings: this.settings(),
      habits,
      today: this.today(),
      streak: this.streaks(parseDay(this.today()), habits.length).current,
      legacyAvailable: false,
      dataDir: "",
      platform: "web",
      desktop: false,
    };
  }

  settings(): Settings {
    const today = this.today();
    const text = (key: string) => {
      const value = this.setting(key);
      return typeof value === "string" && value ? value : null;
    };
    const flag = (key: string, fallback: boolean) => {
      const value = this.setting(key);
      return typeof value === "boolean" ? value : fallback;
    };
    const number = (key: string, fallback: number) => {
      const value = this.setting(key);
      return typeof value === "number" && Number.isInteger(value) ? value : fallback;
    };
    const startDate = text("start_date");
    const birthDate = text("birth_date");
    const reminderTime = text("reminder_time");
    const theme = text("theme");
    return {
      theme: (theme && THEMES.includes(theme) ? theme : "forest") as Settings["theme"],
      startDate: startDate && isDay(startDate) ? startDate : today,
      birthDate: birthDate && isDay(birthDate) ? birthDate : defaultBirth(today),
      lifespan: Math.min(150, Math.max(1, number("lifespan", 85))),
      weekStart: number("week_start", 1) === 0 ? 0 : 1,
      reduceMotion: flag("reduce_motion", false),
      reminderEnabled: flag("reminder_enabled", false),
      reminderTime: reminderTime && parseTime(reminderTime) ? reminderTime : "20:00",
      minimizeToTray: flag("minimize_to_tray", true),
      launchAtLogin: flag("launch_at_login", false),
      onboarded: flag("onboarded", false),
    };
  }

  getDay(day: string): DayState {
    parseDay(day);
    const habits = this.activeHabits();
    return {
      day,
      habits,
      completed: this.completedIds(day),
      target: this.targetFor(day) ?? habits.length,
      note: this.noteFor(day),
      streak: this.streaks(parseDay(this.today()), habits.length).current,
    };
  }

  toggle(habitId: number, day: string): DayState {
    if (parseDay(day) > parseDay(this.today())) fail("You cannot change a future day.");
    const habit = this.habit(habitId);
    if (!habit) fail("This habit does not exist.");
    if (habit!.archived) fail("You cannot change an archived habit.");
    const shard = monthShard(day);
    const key = completionKey(habitId, day);
    if (this.store.get(shard, "c", key)?.v) {
      this.store.put(shard, "c", key, false);
    } else {
      if (this.targetFor(day) === null) {
        this.store.put(shard, "t", day, this.activeHabits().length);
      }
      this.store.put(shard, "c", key, true);
    }
    this.store.commit();
    return this.getDay(day);
  }

  private putHabit(habit: Habit): void {
    const data: HabitData = {
      name: habit.name,
      position: habit.position,
      archived: habit.archived,
      archivedOn: habit.archivedOn,
    };
    this.store.put(META, "habits", String(habit.id), data);
  }

  private nextPosition(): number {
    return Math.max(-1, ...this.allHabits().map((habit) => habit.position)) + 1;
  }

  /** IDs are random, so two browsers that add a habit at the same time do not collide. */
  private newId(): number {
    let id: number;
    do {
      id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    } while (this.store.get(META, "habits", String(id)));
    return id;
  }

  private syncTodayTarget(): void {
    const today = this.today();
    this.store.put(monthShard(today), "t", today, this.activeHabits().length);
  }

  private saveAndList(): Habit[] {
    this.store.commit();
    return this.activeHabits();
  }

  createHabit(name: string): Habit[] {
    const clean = cleanName(name);
    if (this.activeHabits().length >= MAX_HABITS) {
      fail(`You can have a maximum of ${MAX_HABITS} active habits.`);
    }
    this.putHabit({
      id: this.newId(),
      name: clean,
      position: this.nextPosition(),
      archived: false,
      archivedOn: null,
    });
    this.syncTodayTarget();
    return this.saveAndList();
  }

  renameHabit(id: number, name: string): Habit[] {
    const clean = cleanName(name);
    const habit = this.habit(id);
    if (!habit || habit.archived) fail("This habit does not exist.");
    this.putHabit({ ...habit!, name: clean });
    return this.saveAndList();
  }

  reorderHabits(ids: number[]): Habit[] {
    const active = this.activeHabits();
    const given = new Set(ids);
    if (
      ids.length !== active.length ||
      given.size !== active.length ||
      active.some((habit) => !given.has(habit.id))
    ) {
      fail("The habit list changed. Try again.");
    }
    ids.forEach((id, position) => {
      const habit = active.find((entry) => entry.id === id)!;
      if (habit.position !== position) this.putHabit({ ...habit, position });
    });
    return this.saveAndList();
  }

  archiveHabit(id: number): Habit[] {
    const habit = this.habit(id);
    if (!habit) fail("This habit does not exist.");
    if (habit!.archived) fail("This habit is already archived.");
    if (this.activeHabits().length <= 1) fail("You must have at least one active habit.");
    this.putHabit({ ...habit!, archived: true, archivedOn: this.today() });
    this.syncTodayTarget();
    return this.saveAndList();
  }

  restoreHabit(id: number): Habit[] {
    if (this.activeHabits().length >= MAX_HABITS) {
      fail(`You can have a maximum of ${MAX_HABITS} active habits.`);
    }
    const habit = this.habit(id);
    if (!habit || !habit.archived) fail("This habit is already active.");
    this.putHabit({ ...habit!, archived: false, archivedOn: null, position: this.nextPosition() });
    this.syncTodayTarget();
    return this.saveAndList();
  }

  deleteHabit(id: number): Habit[] {
    const habit = this.habit(id);
    if (!habit) fail("This habit does not exist.");
    if (!habit!.archived && this.activeHabits().length <= 1) {
      fail("You must have at least one active habit.");
    }
    this.store.put(META, "habits", String(id), null);
    // Delete the habit's check-ins too, as the database does.
    for (const [shard, sections] of Object.entries(this.store.shards)) {
      for (const [key, rec] of Object.entries(sections.c ?? {})) {
        if (rec.v && splitCompletionKey(key)?.habitId === id) this.store.put(shard, "c", key, false);
      }
    }
    this.syncTodayTarget();
    return this.saveAndList();
  }

  listArchivedHabits(): Habit[] {
    return this.allHabits().filter((habit) => habit.archived);
  }

  listHabits(): Habit[] {
    return this.activeHabits();
  }

  rangeSummary(start: string, end: string): DaySummary[] {
    const from = parseDay(start);
    const to = parseDay(end);
    if (to < from) return [];
    if ((to - from) / DAY_MS > 366 * 200) fail("The date range is too large.");
    const { counts, targets } = this.summaryMaps(from, to);
    const days = [...new Set([...counts.keys(), ...targets.keys()])].sort();
    return days.map((day) => ({
      day,
      count: counts.get(day) ?? 0,
      target: targets.get(day) ?? null,
    }));
  }

  completionsRange(start: string, end: string): HabitMark[] {
    const from = parseDay(start);
    const to = parseDay(end);
    if (to < from) return [];
    const first = isoOf(from);
    const last = isoOf(to);
    const marks: HabitMark[] = [];
    for (const shard of monthsBetween(from, to)) {
      for (const [key, rec] of Object.entries(this.store.section(shard, "c"))) {
        const parsed = splitCompletionKey(key);
        if (!rec.v || !parsed || parsed.day < first || parsed.day > last) continue;
        if (!this.habit(parsed.habitId)) continue;
        marks.push(parsed);
      }
    }
    return marks.sort((a, b) => a.day.localeCompare(b.day) || a.habitId - b.habitId);
  }

  stats(start: string, end: string): Stats {
    const from = parseDay(start);
    const to = parseDay(end);
    if (to < from) {
      return { days: 0, perfectDays: 0, activeDays: 0, rate: 0, bestStreak: 0, perHabit: [] };
    }
    const days = (to - from) / DAY_MS + 1;
    const active = this.activeHabits();
    const { counts, targets } = this.summaryMaps(from, to);
    let perfect = 0;
    let activeDays = 0;
    let best = 0;
    let run = 0;
    for (let time = from; time <= to; time += DAY_MS) {
      const day = isoOf(time);
      const count = counts.get(day) ?? 0;
      const target = targets.get(day) ?? active.length;
      if (count > 0) activeDays += 1;
      if (target > 0 && count >= target) {
        perfect += 1;
        run += 1;
        best = Math.max(best, run);
      } else {
        run = 0;
      }
    }

    const perHabit: HabitStat[] = active.map((habit) => ({
      habitId: habit.id,
      name: habit.name,
      completions: 0,
      rate: 0,
    }));
    const tally = new Map<number, number>();
    for (const mark of this.completionsRange(start, end)) {
      tally.set(mark.habitId, (tally.get(mark.habitId) ?? 0) + 1);
    }
    for (const [habitId, count] of tally) {
      const stat = perHabit.find((entry) => entry.habitId === habitId);
      if (stat) stat.completions = count;
      else perHabit.push({ habitId, name: this.habit(habitId)!.name, completions: count, rate: 0 });
    }
    for (const stat of perHabit) stat.rate = stat.completions / days;

    return {
      days,
      perfectDays: perfect,
      activeDays,
      rate: perfect / days,
      bestStreak: best,
      perHabit,
    };
  }

  streak(through: string | null): Streak {
    const day = through === null ? parseDay(this.today()) : parseDay(through);
    return this.streaks(day, this.activeHabits().length);
  }

  getNote(day: string): string | null {
    parseDay(day);
    return this.noteFor(day);
  }

  setNote(day: string, body: string): string | null {
    parseDay(day);
    const clean = body.trim();
    if (!clean) {
      if (this.noteFor(day) !== null) this.store.put(monthShard(day), "n", day, null);
      this.store.commit();
      return null;
    }
    if ([...clean].length > 5000) fail("A note can have a maximum of 5000 characters.");
    this.store.put(monthShard(day), "n", day, clean);
    this.store.commit();
    return clean;
  }

  updateSettings(patch: SettingsPatch): Settings {
    const today = parseDay(this.today());
    const current = this.settings();
    const values: [string, unknown][] = [];

    if (patch.theme !== undefined) {
      if (!THEMES.includes(patch.theme)) fail("This theme does not exist.");
      values.push(["theme", patch.theme]);
    }
    if (patch.startDate !== undefined) {
      parseDay(patch.startDate);
      values.push(["start_date", patch.startDate]);
    }
    if (patch.birthDate !== undefined) {
      if (parseDay(patch.birthDate) >= today) fail("The birth date must be in the past.");
      values.push(["birth_date", patch.birthDate]);
    }
    if (patch.lifespan !== undefined) {
      if (!Number.isInteger(patch.lifespan) || patch.lifespan < 1 || patch.lifespan > 150) {
        fail("The expected age must be between 1 and 150.");
      }
      values.push(["lifespan", patch.lifespan]);
    }
    if (patch.weekStart !== undefined) {
      if (patch.weekStart !== 0 && patch.weekStart !== 1) {
        fail("The week must start on Sunday or Monday.");
      }
      values.push(["week_start", patch.weekStart]);
    }
    if (patch.reduceMotion !== undefined) values.push(["reduce_motion", patch.reduceMotion]);
    if (patch.reminderEnabled !== undefined) values.push(["reminder_enabled", patch.reminderEnabled]);
    if (patch.reminderTime !== undefined) {
      if (!parseTime(patch.reminderTime)) fail("Use the time format HH:MM.");
      values.push(["reminder_time", patch.reminderTime]);
    }
    if (patch.minimizeToTray !== undefined) values.push(["minimize_to_tray", patch.minimizeToTray]);
    if (patch.launchAtLogin !== undefined) values.push(["launch_at_login", patch.launchAtLogin]);
    if (patch.onboarded !== undefined) values.push(["onboarded", patch.onboarded]);

    // Only a change to the birth date or lifespan is checked against today.
    if (patch.birthDate !== undefined || patch.lifespan !== undefined) {
      const birth = parseDay(patch.birthDate ?? current.birthDate);
      const lifespan = patch.lifespan ?? current.lifespan;
      const date = new Date(birth);
      const year = date.getUTCFullYear() + lifespan;
      let end = Date.UTC(year, date.getUTCMonth(), date.getUTCDate());
      if (new Date(end).getUTCDate() !== date.getUTCDate()) {
        end = Date.UTC(year, date.getUTCMonth(), 28);
      }
      if (end <= today) fail("The expected age must be more than your current age.");
    }

    for (const [key, value] of values) this.store.put(META, "settings", key, value);
    this.store.commit();
    return this.settings();
  }

  // ------------------------------------------------------ export, import

  exportBundle(): ExportBundle {
    const settings: Record<string, unknown> = {};
    const current = this.settings();
    const resolved: Record<string, unknown> = {
      theme: current.theme,
      start_date: current.startDate,
      birth_date: current.birthDate,
      lifespan: current.lifespan,
      week_start: current.weekStart,
      reduce_motion: current.reduceMotion,
      reminder_enabled: current.reminderEnabled,
      reminder_time: current.reminderTime,
      minimize_to_tray: current.minimizeToTray,
      launch_at_login: current.launchAtLogin,
      onboarded: current.onboarded,
    };
    Object.assign(settings, resolved);
    const legacy = this.setting("legacy_imported_at");
    if (legacy !== null) settings.legacy_imported_at = legacy;

    const known = new Set(this.allHabits().map((habit) => habit.id));
    const completions: ExportBundle["completions"] = [];
    const targets: ExportBundle["targets"] = [];
    const notes: ExportBundle["notes"] = [];
    for (const [id, shard] of Object.entries(this.store.shards)) {
      if (id === META) continue;
      for (const [key, rec] of Object.entries(shard.c ?? {})) {
        const parsed = splitCompletionKey(key);
        if (rec.v && parsed && known.has(parsed.habitId)) completions.push(parsed);
      }
      for (const [day, rec] of Object.entries(shard.t ?? {})) {
        if (typeof rec.v === "number") targets.push({ day, total: rec.v });
      }
      for (const [day, rec] of Object.entries(shard.n ?? {})) {
        if (typeof rec.v === "string") notes.push({ day, body: rec.v });
      }
    }
    completions.sort((a, b) => a.day.localeCompare(b.day) || a.habitId - b.habitId);
    targets.sort((a, b) => a.day.localeCompare(b.day));
    notes.sort((a, b) => a.day.localeCompare(b.day));

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      app: "span",
      settings,
      habits: this.allHabits(),
      completions,
      targets,
      notes,
    };
  }

  exportJson(): string {
    return JSON.stringify(this.exportBundle(), null, 2);
  }

  /** Replaces all data with a backup. A bad file leaves the data as it was. */
  importJson(text: string): ImportResult {
    let bundle: Partial<ExportBundle>;
    try {
      bundle = JSON.parse(text);
    } catch {
      return fail("This file is not a span backup.");
    }
    if (
      typeof bundle !== "object" ||
      bundle === null ||
      typeof bundle.version !== "number" ||
      !Array.isArray(bundle.habits) ||
      !Array.isArray(bundle.completions) ||
      !Array.isArray(bundle.targets) ||
      !Array.isArray(bundle.notes) ||
      typeof bundle.settings !== "object" ||
      bundle.settings === null
    ) {
      return fail("This file is not a span backup.");
    }
    if (bundle.version !== 1) {
      fail("A newer version of span made this backup. Update span and try again.");
    }

    const ids = new Set<number>();
    const habits: Habit[] = [];
    for (const raw of bundle.habits) {
      if (typeof raw !== "object" || raw === null || !Number.isSafeInteger(raw.id)) {
        return fail("This file is not a span backup.");
      }
      const name = typeof raw.name === "string" ? raw.name.trim() : "";
      if (!name) continue;
      if (ids.has(raw.id)) fail("This backup contains the same habit two times.");
      ids.add(raw.id);
      habits.push({
        id: raw.id,
        name: [...name].slice(0, 80).join(""),
        position: Number.isFinite(raw.position) ? raw.position : 0,
        archived: Boolean(raw.archived),
        archivedOn: isDay(raw.archivedOn) ? raw.archivedOn : null,
      });
    }
    const completions = bundle.completions.filter(
      (entry) => entry && ids.has(entry.habitId) && isDay(entry.day),
    );
    const targets = bundle.targets.filter(
      (entry) => entry && Number.isInteger(entry.total) && entry.total >= 0 && isDay(entry.day),
    );
    const notes = bundle.notes
      .filter((entry) => entry && isDay(entry.day) && typeof entry.body === "string")
      .map((entry) => ({ day: entry.day, body: [...entry.body.trim()].slice(0, 5000).join("") }))
      .filter((entry) => entry.body);
    const settings = Object.entries(bundle.settings).filter(([key]) => SETTING_KEYS.includes(key));

    // Replace everything: clear each record that is here now, then write the
    // backup. The later stamps make the backup win in every other copy too.
    for (const [shard, sections] of Object.entries(this.store.shards)) {
      for (const [section, records] of Object.entries(sections)) {
        for (const [key, rec] of Object.entries(records)) {
          const empty = section === "c" ? false : null;
          if (rec.v !== empty) this.store.put(shard, section, key, empty);
        }
      }
    }
    for (const habit of habits) this.putHabit(habit);
    for (const entry of completions) {
      this.store.put(monthShard(entry.day), "c", completionKey(entry.habitId, entry.day), true);
    }
    for (const entry of targets) this.store.put(monthShard(entry.day), "t", entry.day, entry.total);
    for (const entry of notes) this.store.put(monthShard(entry.day), "n", entry.day, entry.body);
    for (const [key, value] of settings) this.store.put(META, "settings", key, value);
    this.store.put(META, "settings", "onboarded", true);
    this.store.commit();
    this.seedDefaults();

    return {
      habits: habits.length,
      completions: completions.length,
      days: targets.length,
      notes: notes.length,
    };
  }
}
