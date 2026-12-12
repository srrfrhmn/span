/**
 * The web app's data. Every value is a record with a stamp, so two copies of
 * the data (two browsers, or a browser and the cloud) merge record by record:
 * the record with the higher stamp wins. A deleted value stays as a record
 * with `v: null` (or `false` for a check-in), so a delete also syncs.
 *
 * Records are grouped in shards. `meta` holds habits, their subtasks (`s`)
 * and settings. Each month has its own shard, `m2026-12`, with check-ins
 * (`c`), ticked subtasks (`sc`), targets (`t`) and notes (`n`). A shard is one
 * document in the cloud.
 */

export interface Rec<T = unknown> {
  v: T;
  at: number;
}

export type Section = Record<string, Rec>;
export type Shard = Record<string, Section>;
export type Shards = Record<string, Shard>;

export const META = "meta";

export interface HabitData {
  name: string;
  position: number;
  archived: boolean;
  archivedOn: string | null;
}

export interface StepData {
  habitId: number;
  name: string;
  position: number;
}

export const monthShard = (day: string): string => `m${day.slice(0, 7)}`;
/** The key of a check-in (`c`) or of a ticked subtask (`sc`): the habit or subtask ID and the day. */
export const completionKey = (id: number, day: string): string => `${id}_${day}`;

export function splitCompletionKey(key: string): { habitId: number; day: string } | null {
  const index = key.indexOf("_");
  if (index < 1) return null;
  const habitId = Number(key.slice(0, index));
  if (!Number.isSafeInteger(habitId)) return null;
  return { habitId, day: key.slice(index + 1) };
}

/** True when `next` must replace `current`. Equal stamps pick one value the same way everywhere. */
export function wins(current: Rec | undefined, next: Rec | undefined): boolean {
  if (!next) return false;
  if (!current) return true;
  if (next.at !== current.at) return next.at > current.at;
  if (next.v === current.v) return false;
  return JSON.stringify(next.v) < JSON.stringify(current.v);
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isRec = (value: unknown): value is Rec =>
  isObject(value) && "v" in value && typeof value.at === "number" && Number.isFinite(value.at);

/** Keeps only the records of data from outside (storage, the cloud). */
export function cleanShard(raw: unknown): Shard {
  const shard: Shard = {};
  if (!isObject(raw)) return shard;
  for (const [name, section] of Object.entries(raw)) {
    if (!isObject(section)) continue;
    shard[name] = {};
    for (const [key, rec] of Object.entries(section)) {
      if (isRec(rec)) shard[name][key] = { v: rec.v, at: rec.at };
    }
  }
  return shard;
}

/** The records of `local` that `remote` does not have, or has in an older form. */
export function newerThan(local: Shard | undefined, remote: Shard | undefined): Shard | null {
  if (!local) return null;
  let found = false;
  const out: Shard = {};
  for (const [name, section] of Object.entries(local)) {
    const other = remote?.[name];
    for (const [key, rec] of Object.entries(section)) {
      if (wins(other?.[key], rec)) {
        (out[name] ??= {})[key] = rec;
        found = true;
      }
    }
  }
  return found ? out : null;
}

export interface Storage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

/** A key that may be missing, typed so. (Object.hasOwn needs iOS 15.4, so it is not used.) */
const lookup = <T>(record: Record<string, T>, key: string): T | undefined =>
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;

export const STORAGE_KEY = "span.web.data.v1";

/** Reads a saved copy: this tab's at start, or another tab's after it saves. */
export function parseSaved(raw: string | null): { shards: Shards; clock: number } {
  const out: { shards: Shards; clock: number } = { shards: {}, clock: 0 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? "{}");
  } catch {
    return out; // A damaged copy cannot be read. Start empty rather than fail to open.
  }
  if (!isObject(parsed)) return out;
  if (isObject(parsed.shards)) {
    for (const [id, shard] of Object.entries(parsed.shards)) out.shards[id] = cleanShard(shard);
  }
  if (typeof parsed.clock === "number") out.clock = parsed.clock;
  return out;
}

type Listener = (shards: string[], remote: boolean) => void;

export class DocStore {
  shards: Shards;
  private clock: number;
  // Local cache keys only. Remote stamps need not increase for every winning write.
  private revisions = new Map<string, number>();
  private encoded = new Map<string, string>();
  private dirty = new Set<string>();
  private listeners = new Set<Listener>();

  constructor(private storage: Storage) {
    const saved = parseSaved(storage.getItem(STORAGE_KEY));
    this.shards = saved.shards;
    this.clock = saved.clock;
  }

  get(shard: string, section: string, key: string): Rec | undefined {
    return lookup(this.section(shard, section), key);
  }

  /** The records of one section. Empty if the shard or the section is not there yet. */
  section(shard: string, section: string): Section {
    return lookup(lookup(this.shards, shard) ?? {}, section) ?? {};
  }

  /** A stamp that is later than every stamp this store has seen. */
  private tick(): number {
    this.clock = Math.max(Date.now(), this.clock + 1);
    return this.clock;
  }

  revision(shard: string): number {
    return this.revisions.get(shard) ?? 0;
  }

  put(shard: string, section: string, key: string, v: unknown, at = this.tick()): void {
    ((this.shards[shard] ??= {})[section] ??= {})[key] = { v, at };
    this.revisions.set(shard, this.revision(shard) + 1);
    this.encoded.delete(shard);
    this.dirty.add(shard);
  }

  /** Saves the changes and tells the listeners which shards changed. */
  commit(remote = false): void {
    if (this.dirty.size === 0) return;
    const changed = [...this.dirty];
    this.save();
    this.dirty.clear();
    for (const listener of this.listeners) listener(changed, remote);
  }

  /** Merges records from another copy: the cloud or another tab. Returns true if anything here changed. */
  merge(shards: Shards): boolean {
    let changed = false;
    for (const [id, shard] of Object.entries(shards)) {
      for (const [name, section] of Object.entries(shard)) {
        for (const [key, rec] of Object.entries(section)) {
          this.clock = Math.max(this.clock, rec.at);
          if (!wins(this.get(id, name, key), rec)) continue;
          this.put(id, name, key, rec.v, rec.at);
          changed = true;
        }
      }
    }
    return changed;
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private save(): void {
    try {
      // Keep one atomic v1 write, but only stringify months that changed.
      const parts = Object.keys(this.shards).map((id) => {
        let part = this.encoded.get(id);
        if (part === undefined) {
          part = `${JSON.stringify(id)}:${JSON.stringify(this.shards[id])}`;
          this.encoded.set(id, part);
        }
        return part;
      });
      this.storage.setItem(
        STORAGE_KEY,
        `{"shards":{${parts.join(",")}},"clock":${JSON.stringify(this.clock)}}`,
      );
    } catch {
      throw new Error("The browser cannot save more data. Export a backup.");
    }
  }
}
