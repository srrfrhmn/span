import { format } from "date-fns";
import { iso } from "../lib/dates";
import { heatLevel } from "../lib/heat";
import type { DaySummary } from "../lib/ipc";
import { useApp } from "../state/store";

const fullDate = new Intl.DateTimeFormat("en-US", { dateStyle: "full" });

interface GridProps {
  days: Date[];
  byDay: Map<string, DaySummary>;
  month?: number;
}

export function useDayCell(byDay: GridProps["byDay"], compact = false) {
  const today = useApp((state) => state.today);
  const selected = useApp((state) => state.selectedDay);
  const habits = useApp((state) => state.habits.length);
  const selectDay = useApp((state) => state.selectDay);
  return (day: Date, outside = false) => {
    const key = iso(day);
    const entry = byDay.get(key);
    const count = entry?.count ?? 0;
    const target = entry?.target ?? habits;
    const future = key > today;
    const label =
      fullDate.format(day) + (future ? "" : `, ${count} of ${target} complete`);
    return (
      <button
        key={key}
        className={`day-cell heat-${heatLevel(outside ? 0 : count, target)} ${outside ? "is-outside" : ""} ${key === selected ? "is-selected" : ""}`}
        aria-current={key === today ? "date" : undefined}
        aria-label={label}
        title={label}
        disabled={future}
        onClick={() => void selectDay(key)}
      >
        {!compact && <span>{day.getDate()}</span>}
        {!compact && count > 0 && !outside && (
          <small>
            {count}/{target}
          </small>
        )}
      </button>
    );
  };
}

export function DayGrid({ days, byDay, month }: GridProps) {
  const dayCell = useDayCell(byDay);
  return (
    <div className="calendar">
      {days.slice(0, 7).map((day) => (
        <span key={day.getDay()}>{format(day, "EEE")}</span>
      ))}
      {days.map((day) => dayCell(day, month !== undefined && day.getMonth() !== month))}
    </div>
  );
}

export function HeatLegend() {
  return (
    <div className="legend">
      <span>Less</span>
      {[0, 1, 2, 3, 4, 5].map((step) => (
        <i key={step} className={`legend__cell heat-${step}`} />
      ))}
      <span>More</span>
    </div>
  );
}
