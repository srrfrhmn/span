import { format } from "date-fns";
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { iso, yearWeeks, parse, yearBounds } from "../lib/dates";
import { useDayCell, HeatLegend } from "../components/DayGrid";
import { api, type DaySummary, type Stats } from "../lib/ipc";
import { useApp } from "../state/store";

export function YearView() {
  const selectedDay = useApp((state) => state.selectedDay);
  const today = useApp((state) => state.today);
  const settings = useApp((state) => state.settings);
  const dataVersion = useApp((state) => state.dataVersion);

  const [year, setYear] = useState(() => parse(selectedDay).getFullYear());
  const [summary, setSummary] = useState<DaySummary[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    setYear(parse(selectedDay).getFullYear());
  }, [selectedDay]);

  const bounds = useMemo(() => yearBounds(year), [year]);

  useEffect(() => {
    let alive = true;
    Promise.all([api.rangeSummary(bounds.start, bounds.end), api.stats(bounds.start, bounds.end)])
      .then(([days, aggregate]) => {
        if (!alive) return;
        setSummary(days);
        setStats(aggregate);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [bounds.start, bounds.end, dataVersion]);

  const byDay = useMemo(() => new Map(summary.map((entry) => [entry.day, entry])), [summary]);

  const dayCell = useDayCell(byDay);
  const weeks = useMemo(() => yearWeeks(year, settings.weekStart), [year, settings.weekStart]);
  const scroll = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);

  // Preserve the scroll position when zooming, including the first and last weeks.
  const position = useRef<number | null>(null);
  function toggleScale() {
    const panel = scroll.current;
    if (panel && panel.scrollWidth > panel.clientWidth) {
      position.current = panel.scrollLeft / (panel.scrollWidth - panel.clientWidth);
    }
    setExpanded(!expanded);
  }

  useLayoutEffect(() => {
    const panel = scroll.current;
    if (!panel) return;
    const selected = panel.querySelector<HTMLElement>(".is-selected");
    panel.scrollLeft =
      position.current !== null
        ? position.current * (panel.scrollWidth - panel.clientWidth)
        : selected
          ? selected.offsetLeft - (panel.clientWidth - selected.offsetWidth) / 2
          : 0;
    position.current = null;
  }, [expanded, weeks, selectedDay]);

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head__titles">
          <span className="eyebrow">Year</span>
          <h1>{year}</h1>
          <p className="page-head__sub">A year at a glance</p>
        </div>
        <div className="page-head__actions">
          <div className="day-nav">
            <button
              className="icon-btn"
              aria-label="Previous year"
              onClick={() => setYear((value) => value - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <button
              className="icon-btn"
              aria-label="Next year"
              onClick={() => setYear((value) => value + 1)}
            >
              <ChevronRight size={17} />
            </button>
            <button className="btn ghost small" onClick={() => setYear(parse(today).getFullYear())}>
              This year
            </button>
          </div>
        </div>
      </header>

      <div className="year-layout">
        <section className="panel year-panel">
          <div className="panel__head">
            <div>
              <h2>Daily activity</h2>
              <p className="year-hint">Swipe to see more weeks</p>
            </div>
            <button className="btn ghost small" onClick={toggleScale}>
              {expanded ? <ZoomOut size={16} /> : <ZoomIn size={16} />}
              {expanded ? "Overview" : "Show dates"}
            </button>
          </div>
          <div ref={scroll} className={`year-scroll ${expanded ? "is-expanded" : ""}`}>
            <div className="year-week year-labels" aria-hidden>
              <span />
              {weeks[0].map((day) => (
                <span key={day.getDay()}>{format(day, "EEE")}</span>
              ))}
            </div>
            {weeks.map((week) => {
              const first = week.find((day) => day.getDate() === 1 && day.getFullYear() === year);
              return (
                <div className="year-week" key={iso(week[0])}>
                  <span>{first && format(first, "MMM")}</span>
                  {week.map((day) =>
                    day.getFullYear() === year ? dayCell(day) : <span key={iso(day)} />,
                  )}
                </div>
              );
            })}
          </div>
          <HeatLegend />
        </section>

        <aside className="year-side">
          <section className="panel stat-panel">
            <h2>This year</h2>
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
        </aside>
      </div>
    </div>
  );
}
