import { addMonths, format, isSameMonth, subMonths } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { iso, monthMatrix, parse } from "../lib/dates";
import { DayGrid, HeatLegend } from "../components/DayGrid";
import { usePeriod } from "../hooks/usePeriod";
import { useApp } from "../state/store";

export function MonthView() {
  const selectedDay = useApp((state) => state.selectedDay);
  const today = useApp((state) => state.today);
  const settings = useApp((state) => state.settings);

  const [cursor, setCursor] = useState(() => parse(selectedDay));

  useEffect(() => {
    const next = parse(selectedDay);
    setCursor((current) => (isSameMonth(current, next) ? current : next));
  }, [selectedDay]);

  const grid = useMemo(
    () => monthMatrix(cursor, settings.weekStart),
    [cursor, settings.weekStart],
  );
  const monthStart = iso(new Date(cursor.getFullYear(), cursor.getMonth(), 1));
  const monthEnd = iso(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0));

  const { byDay, stats } = usePeriod(
    iso(grid[0]), iso(grid[grid.length - 1]), monthStart, monthEnd,
  );

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head__titles">
          <span className="eyebrow">Month</span>
          <h1>{format(cursor, "MMMM")}</h1>
          <p className="page-head__sub">{format(cursor, "yyyy")}</p>
        </div>
        <div className="page-head__actions">
          <div className="day-nav">
            <button className="icon-btn" aria-label="Previous month" onClick={() => setCursor((c) => subMonths(c, 1))}>
              <ChevronLeft size={17} />
            </button>
            <button className="icon-btn" aria-label="Next month" onClick={() => setCursor((c) => addMonths(c, 1))}>
              <ChevronRight size={17} />
            </button>
            <button
              className="btn ghost small"
              onClick={() => {
                const now = parse(today);
                setCursor(now);
              }}
            >
              This month
            </button>
          </div>
        </div>
      </header>

      <div className="month-layout">
        <section className="panel calendar-panel">
          <DayGrid days={grid} byDay={byDay} month={cursor.getMonth()} />
          <HeatLegend />
        </section>

        <aside className="month-side">
          <section className="panel stat-panel">
            <h2>This month</h2>
            <div className="big-stat">
              <strong>{Math.round((stats?.rate ?? 0) * 100)}%</strong>
              <span>completion</span>
            </div>
            <div className="meter">
              <i style={{ width: `${Math.round((stats?.rate ?? 0) * 100)}%` }} />
            </div>
            <dl className="stat-list">
              <div>
                <dt>Complete days</dt>
                <dd>{stats?.perfectDays ?? 0}</dd>
              </div>
              <div>
                <dt>Active days</dt>
                <dd>{stats?.activeDays ?? 0}</dd>
              </div>
              <div>
                <dt>Best streak</dt>
                <dd>{stats?.bestStreak ?? 0}</dd>
              </div>
            </dl>
          </section>

          <section className="panel">
            <h2>Per habit</h2>
            <ul className="consistency">
              {(stats?.perHabit ?? []).map((habit) => (
                <li key={habit.habitId}>
                  <span>{habit.name}</span>
                  <span className="consistency__bar">
                    <i style={{ width: `${Math.round(habit.rate * 100)}%` }} />
                  </span>
                  <em>{Math.round(habit.rate * 100)}%</em>
                </li>
              ))}
              {!stats?.perHabit.length ? <li className="muted">No habits yet.</li> : null}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
