import { useEffect, useMemo, useState } from "react";
import { api, type DaySummary, type Stats } from "../lib/ipc";
import { web } from "../lib/platform";
import { webBackend } from "../lib/web";
import { useApp } from "../state/store";

interface Period {
  byDay: Map<string, DaySummary>;
  stats: Stats | null;
}

function period(days: DaySummary[], stats: Stats | null): Period {
  return { byDay: new Map(days.map((entry) => [entry.day, entry])), stats };
}

// The calendar can include adjacent days outside the statistics period.
// In a browser the records are already in memory. Build the grid once with
// its data, avoiding a blank render and a second pass over every date.
export function usePeriod(start: string, end: string, statsStart = start, statsEnd = end): Period {
  const version = useApp((state) => state.dataVersion);
  const [native, setNative] = useState(() => period([], null));
  const local = useMemo(() => {
    if (!web) return null;
    const db = webBackend();
    return period(db.rangeSummary(start, end), db.stats(statsStart, statsEnd));
  }, [start, end, statsStart, statsEnd, version]);

  useEffect(() => {
    if (web) return;
    let alive = true;
    Promise.all([api.rangeSummary(start, end), api.stats(statsStart, statsEnd)])
      .then(([days, stats]) => {
        if (alive) setNative(period(days, stats));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [start, end, statsStart, statsEnd, version]);

  return local ?? native;
}
