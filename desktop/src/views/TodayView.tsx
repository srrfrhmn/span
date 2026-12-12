import { DayGrid } from "../components/DayGrid";
import { addDays, format } from "date-fns";
import {
  ChevronLeft,
  ChevronRight,
  NotebookPen,
  Plus,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { HabitRow } from "../components/HabitRow";
import { Ring } from "../components/Ring";
import { iso, lastSevenDays, longDate, parse } from "../lib/dates";
import { api, type HabitMark } from "../lib/ipc";
import { usePeriod } from "../hooks/usePeriod";
import { useApp } from "../state/store";

const noSteps: number[] = [];

export function TodayView() {
  const day = useApp((state) => state.day);
  const habits = useApp((state) => state.habits);
  const selectedDay = useApp((state) => state.selectedDay);
  const today = useApp((state) => state.today);
  const selectDay = useApp((state) => state.selectDay);
  const addHabit = useApp((state) => state.addHabit);
  const saveNote = useApp((state) => state.setNote);

  const [marks, setMarks] = useState<HabitMark[]>([]);
  const loadedDay = day?.day;
  const savedNote = day?.note ?? "";
  const [note, setNoteDraft] = useState({ day: loadedDay ?? "", body: savedNote });
  const unsavedNote = useRef<{ day: string; body: string } | null>(null);
  const [noteState, setNoteState] = useState<"saved" | "saving">("saved");
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");

  const selected = parse(selectedDay);
  const isToday = selectedDay === today;
  const completed = day?.completed.length ?? 0;
  const target = day?.target ?? 0;
  const ratio = target > 0 ? Math.min(1, completed / target) : 0;
  const perfect = target > 0 && completed >= target;

  useEffect(() => {
    let alive = true;
    const end = parse(selectedDay);
    // Only the selected day can change on a tap. Read its check-ins from the
    // live day state. A reload (including sync and import) replaces habits.
    api
      .completionsRange(iso(addDays(end, -399)), iso(addDays(end, -1)))
      .then((rows) => {
        if (alive) setMarks(rows);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [selectedDay, habits]);

  // Load the note when a different day is shown. Unsaved text for the previous
  // day is saved first. The draft is not reset when the saved note changes,
  // so trimming on save never eats spaces or keystrokes typed mid-save.
  useEffect(() => {
    if (!loadedDay) return;
    const unsaved = unsavedNote.current;
    if (unsaved && unsaved.day !== loadedDay) {
      unsavedNote.current = null;
      void saveNote(unsaved.day, unsaved.body);
    }
    setNoteDraft((current) =>
      current.day === loadedDay ? current : { day: loadedDay, body: savedNote },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedDay]);

  useEffect(() => {
    if (!loadedDay || note.day !== loadedDay) return;
    if (note.body.trim() === savedNote) {
      unsavedNote.current = null;
      setNoteState("saved");
      return;
    }
    unsavedNote.current = note;
    setNoteState("saving");
    const handle = window.setTimeout(() => {
      unsavedNote.current = null;
      void saveNote(note.day, note.body);
    }, 650);
    return () => window.clearTimeout(handle);
  }, [note, loadedDay, savedNote, saveNote]);

  // Leaving the Today view must not drop a note that is still waiting to save.
  useEffect(
    () => () => {
      const unsaved = unsavedNote.current;
      if (unsaved) void saveNote(unsaved.day, unsaved.body);
    },
    [saveNote],
  );

  const marksByHabit = useMemo(() => {
    const map = new Map<number, Set<string>>();
    for (const mark of marks) {
      const set = map.get(mark.habitId) ?? new Set<string>();
      set.add(mark.day);
      map.set(mark.habitId, set);
    }
    return map;
  }, [marks]);

  const priorStreaks = useMemo(() => {
    const result = new Map<number, number>();
    const cursor = parse(selectedDay);
    for (let count = 1; count < 400; count++) {
      cursor.setDate(cursor.getDate() - 1);
      const key = iso(cursor);
      let found = false;
      for (const [id, days] of marksByHabit) {
        if ((result.get(id) ?? 0) !== count - 1 || !days.has(key)) continue;
        result.set(id, count);
        found = true;
      }
      if (!found) break;
    }
    return result;
  }, [marksByHabit, selectedDay]);

  const week = useMemo(() => lastSevenDays(parse(selectedDay)).map((entry) => ({
    day: iso(entry),
    label: format(entry, "EEE, MMM d"),
  })), [selectedDay]);
  const currentWeek = useMemo(() => lastSevenDays(parse(today)), [today]);
  const { byDay: weekMap, stats } = usePeriod(
    iso(currentWeek[0]), today, iso(addDays(parse(today), -29)),
  );

  const shiftDay = (offset: number) => {
    void selectDay(iso(addDays(selected, offset)));
  };

  const submitHabit = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;
    try {
      await addHabit(name);
      setNewName("");
      setAdding(false);
    } catch {
      // the store surfaces the error
    }
  };

  return (
    <div className="page today-page">
      <header className="page-head">
        <div className="page-head__titles">
          <span className="eyebrow">Daily check-in</span>
          <h1>{isToday ? "Today" : format(selected, "EEEE")}</h1>
          <p className="page-head__sub">{longDate(selectedDay)}</p>
        </div>

        <div className="page-head__actions">
          <div className="day-nav">
            <button className="icon-btn" aria-label="Previous day" onClick={() => shiftDay(-1)}>
              <ChevronLeft size={17} />
            </button>
            <button className="icon-btn" aria-label="Next day" onClick={() => shiftDay(1)} disabled={selectedDay >= today}>
              <ChevronRight size={17} />
            </button>
            {!isToday ? (
              <button className="btn ghost small" onClick={() => void selectDay(today)}>
                Today
              </button>
            ) : null}
          </div>
          <div className="today-progress">
            <Ring value={ratio} label={`${completed} of ${target} habits complete`} />
            <div>
              <strong>
                {completed}
                <span> / {target}</span>
              </strong>
              <small>{perfect ? "Complete" : target ? `${target - completed} left` : "No habits"}</small>
            </div>
          </div>
        </div>
      </header>

      <div className="today-grid">
        <section className="panel habits-panel">
          <div className="panel__head">
            <div>
              <h2>Daily habits</h2>
              <p>{habits.length ? `${completed} of ${target} complete` : "Add habits to track"}</p>
            </div>
            {habits.length < 10 ? (
              <button className="btn ghost small" onClick={() => setAdding(true)}>
                <Plus size={14} /> Add habit
              </button>
            ) : null}
          </div>

          {perfect ? (
            <div className="perfect-banner">
              <Sparkles size={16} />
              <span>All habits complete.</span>
            </div>
          ) : null}

          <div className="habit-list">
            {habits.map((habit) => (
              <HabitRow
                key={habit.id}
                habit={habit}
                done={day?.completed.includes(habit.id) ?? false}
                checkedSteps={habit.steps.length ? day?.checkedSteps ?? noSteps : noSteps}
                priorStreak={priorStreaks.get(habit.id) ?? 0}
                week={week}
                priorDays={marksByHabit.get(habit.id)}
              />
            ))}

            {habits.length === 0 ? (
              <div className="empty-state">
                <p>No habits.</p>
                <button className="btn primary small" onClick={() => setAdding(true)}>
                  <Plus size={14} /> Add a habit
                </button>
              </div>
            ) : null}
          </div>

          {adding ? (
            <form className="add-habit" onSubmit={(event) => void submitHabit(event)}>
              <input
                autoFocus
                value={newName}
                maxLength={80}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="Habit name"
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setAdding(false);
                    setNewName("");
                  }
                }}
              />
              <button className="btn primary small" type="submit" disabled={!newName.trim()}>
                Add
              </button>
              <button
                type="button"
                className="btn ghost small"
                onClick={() => {
                  setAdding(false);
                  setNewName("");
                }}
              >
                Cancel
              </button>
            </form>
          ) : null}
        </section>

        <div className="today-side">
          <section className="panel week-panel">
            <div className="panel__head">
              <div>
                <h2>Last 7 days</h2>
                <p>Select a day to see it</p>
              </div>
            </div>
            <DayGrid days={currentWeek} byDay={weekMap} />
          </section>

          <section className="panel momentum-panel">
            <div className="panel__head">
              <div>
                <h2>Last 30 days</h2>
                <p>Completion rate</p>
              </div>
              <span className="momentum-panel__icon">
                <TrendingUp size={16} />
              </span>
            </div>
            <div className="momentum">
              <strong>{Math.round((stats?.rate ?? 0) * 100)}%</strong>
              <span>completion</span>
              <div className="meter">
                <i style={{ width: `${Math.round((stats?.rate ?? 0) * 100)}%` }} />
              </div>
            </div>
            <div className="mini-stats">
              <div>
                <strong>{stats?.perfectDays ?? 0}</strong>
                <span>complete days</span>
              </div>
              <div>
                <strong>{stats?.bestStreak ?? 0}</strong>
                <span>best streak</span>
              </div>
            </div>
          </section>

          <section className="panel note-panel">
            <div className="panel__head">
              <div>
                <h2>
                  <NotebookPen size={15} /> Daily note
                </h2>
                <p>Stored on this device</p>
              </div>
              <span className={`note-state ${noteState === "saving" ? "is-saving" : ""}`}>
                {noteState === "saving" ? "Saving…" : "Saved"}
              </span>
            </div>
            <textarea
              className="note-input"
              value={note.day === loadedDay ? note.body : savedNote}
              maxLength={5000}
              placeholder="Write a note"
              onChange={(event) => {
                if (!loadedDay) return;
                setNoteDraft({ day: loadedDay, body: event.target.value });
              }}
            />
          </section>
        </div>
      </div>
    </div>
  );
}
