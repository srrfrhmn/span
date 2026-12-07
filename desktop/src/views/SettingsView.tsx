import { open, save } from "@tauri-apps/plugin-dialog";
import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from "@tauri-apps/plugin-autostart";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Bell,
  Check,
  Cloud,
  Copy,
  Database,
  Download,
  GripVertical,
  HardDriveDownload,
  LogOut,
  Plus,
  Power,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ThemePicker } from "../components/ThemePicker";
import { Toggle } from "../components/Toggle";
import { todayISO } from "../lib/dates";
import { ask, downloadText, pickTextFile } from "../lib/dialogs";
import { api, type ThemeKey } from "../lib/ipc";
import { isPermissionGranted, requestPermission } from "../lib/notify";
import { webBackend } from "../lib/web";
import { signIn, signOut, syncAvailable, useSync, type SyncStatus } from "../lib/web/sync";
import { errorMessage, useApp } from "../state/store";

const MAX_HABITS = 10;

export function SettingsView() {
  const settings = useApp((state) => state.settings);
  const habits = useApp((state) => state.habits);
  const archived = useApp((state) => state.archived);
  const dataDir = useApp((state) => state.dataDir);
  const legacyAvailable = useApp((state) => state.legacyAvailable);
  const desktop = useApp((state) => state.desktop);
  const web = useApp((state) => state.web);
  const saveSettings = useApp((state) => state.saveSettings);
  const addHabit = useApp((state) => state.addHabit);
  const renameHabit = useApp((state) => state.renameHabit);
  const reorderHabits = useApp((state) => state.reorderHabits);
  const archiveHabit = useApp((state) => state.archiveHabit);
  const restoreHabit = useApp((state) => state.restoreHabit);
  const deleteHabit = useApp((state) => state.deleteHabit);
  const loadArchived = useApp((state) => state.loadArchived);
  const reload = useApp((state) => state.reload);
  const toast = useApp((state) => state.toast);

  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [newHabit, setNewHabit] = useState("");
  const [drag, setDrag] = useState<{ id: number; from: number; to: number; dy: number } | null>(
    null,
  );
  const dragMeta = useRef<{ startY: number; mids: number[]; top: number; height: number; step: number } | null>(
    null,
  );
  const rowRefs = useRef(new Map<number, HTMLDivElement>());
  const [birth, setBirth] = useState(settings.birthDate);
  const [lifespan, setLifespan] = useState(String(settings.lifespan));
  const [weekStart, setWeekStart] = useState<0 | 1>(settings.weekStart);
  const [launchAtLogin, setLaunchAtLogin] = useState(settings.launchAtLogin);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDrafts(Object.fromEntries(habits.map((habit) => [habit.id, habit.name])));
  }, [habits]);

  useEffect(() => {
    setBirth(settings.birthDate);
    setLifespan(String(settings.lifespan));
    setWeekStart(settings.weekStart);
  }, [settings.birthDate, settings.lifespan, settings.weekStart]);

  useEffect(() => {
    void loadArchived();
  }, [loadArchived]);

  useEffect(() => {
    if (!desktop) return;
    void isAutostartEnabled()
      .then((enabled) => setLaunchAtLogin(enabled))
      .catch(() => undefined);
  }, [desktop]);

  const pickTheme = (theme: ThemeKey) => {
    void saveSettings({ theme }).catch((error) => toast(errorMessage(error), "error"));
  };

  const commitName = async (id: number) => {
    const habit = habits.find((entry) => entry.id === id);
    const draft = (drafts[id] ?? "").trim();
    if (!habit) return;
    if (!draft) {
      setDrafts((current) => ({ ...current, [id]: habit.name }));
      return;
    }
    if (draft !== habit.name) {
      try {
        await renameHabit(id, draft);
      } catch {
        setDrafts((current) => ({ ...current, [id]: habit.name }));
      }
    }
  };

  const move = (id: number, delta: number) => {
    const index = habits.findIndex((habit) => habit.id === id);
    const next = index + delta;
    if (index < 0 || next < 0 || next >= habits.length) return;
    const ids = habits.map((habit) => habit.id);
    [ids[index], ids[next]] = [ids[next], ids[index]];
    void reorderHabits(ids);
  };

  // Pointer-driven reordering: the real card follows the cursor at full
  // opacity and the others slide aside, instead of the browser's faded preview.
  const startDrag = (event: React.PointerEvent<HTMLSpanElement>, id: number, index: number) => {
    if (event.button !== 0) return;
    const rects = habits.map((habit) => rowRefs.current.get(habit.id)?.getBoundingClientRect());
    if (rects.some((rect) => !rect)) return;
    const list = rects as DOMRect[];
    const own = list[index];
    const gap = list.length > 1 ? list[1].top - list[0].bottom : 0;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragMeta.current = {
      startY: event.clientY,
      mids: list.map((rect) => rect.top + rect.height / 2),
      top: own.top,
      height: own.height,
      step: own.height + gap,
    };
    setDrag({ id, from: index, to: index, dy: 0 });
  };

  const moveDrag = (event: React.PointerEvent<HTMLSpanElement>) => {
    const meta = dragMeta.current;
    if (!drag || !meta) return;
    const dy = event.clientY - meta.startY;
    const center = meta.top + meta.height / 2 + dy;
    let to = 0;
    meta.mids.forEach((mid, index) => {
      if (index !== drag.from && mid < center) to += 1;
    });
    setDrag({ ...drag, dy, to });
  };

  const endDrag = (commit: boolean) => {
    const current = drag;
    dragMeta.current = null;
    setDrag(null);
    if (!commit || !current || current.from === current.to) return;
    const ids = habits.map((habit) => habit.id);
    ids.splice(current.from, 1);
    ids.splice(current.to, 0, current.id);
    void reorderHabits(ids);
  };

  const shiftFor = (index: number): number => {
    const meta = dragMeta.current;
    if (!drag || !meta) return 0;
    if (index === drag.from) return drag.dy;
    if (drag.from < drag.to && index > drag.from && index <= drag.to) return -meta.step;
    if (drag.from > drag.to && index >= drag.to && index < drag.from) return meta.step;
    return 0;
  };

  const submitHabit = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = newHabit.trim();
    if (!name) return;
    try {
      await addHabit(name);
      setNewHabit("");
    } catch {
      // handled by the store
    }
  };

  const archive = async (id: number) => {
    if (habits.length <= 1) {
      toast("You must have at least one active habit.", "error");
      return;
    }
    const habit = habits.find((entry) => entry.id === id);
    if (!habit) return;
    const ok = await ask(`Archive “${habit.name}”? Its history is kept.`, {
      title: "Archive habit",
      kind: "warning",
    });
    if (ok) await archiveHabit(id);
  };

  const remove = async (id: number) => {
    const habit = archived.find((entry) => entry.id === id);
    if (!habit) return;
    const ok = await ask(`Delete “${habit.name}” and all its history? You cannot undo this.`, {
      title: "Delete habit",
      kind: "warning",
    });
    if (ok) await deleteHabit(id);
  };

  const saveProfile = async () => {
    try {
      await saveSettings({
        birthDate: birth,
        lifespan: Number(lifespan),
        weekStart,
      });
      toast("Profile saved.", "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  };

  const toggleReminder = async (value: boolean) => {
    if (value) {
      let granted = await isPermissionGranted().catch(() => false);
      if (!granted) {
        const result = await requestPermission().catch(() => "denied");
        granted = result === "granted";
      }
      if (!granted) {
        toast(
          web
            ? "Notifications are blocked. Allow them in the browser settings."
            : "Notifications are blocked. Allow them in the system settings.",
          "error",
        );
        return;
      }
    }
    try {
      await saveSettings({ reminderEnabled: value });
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  };

  const toggleAutostart = async (value: boolean) => {
    try {
      if (value) await enableAutostart();
      else await disableAutostart();
      setLaunchAtLogin(value);
      await saveSettings({ launchAtLogin: value });
    } catch {
      toast("Launch at login works only in an installed build.", "error");
    }
  };

  const doExport = async () => {
    if (web) {
      try {
        downloadText(`span-backup-${todayISO()}.json`, webBackend().exportJson());
        toast("Backup exported.", "success");
      } catch (error) {
        toast(errorMessage(error), "error");
      }
      return;
    }
    if (!desktop) {
      await doMobileExport();
      return;
    }
    const path = await save({
      title: "Export span data",
      defaultPath: `span-backup-${todayISO()}.json`,
      filters: [{ name: "span backup", extensions: ["json"] }],
    });
    if (!path) return;
    setBusy(true);
    try {
      await api.exportTo(path);
      toast("Backup exported.", "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  // iOS cannot write to the file a save dialog picks. Write the backup into
  // the app's Documents folder first, with the same name: the save dialog
  // then copies that file to the place the user picks.
  const doMobileExport = async () => {
    const fileName = `span-backup-${todayISO()}.json`;
    setBusy(true);
    try {
      await api.exportToDocuments(fileName);
      const picked = await save({ title: "Export span data", defaultPath: fileName });
      if (picked) toast("Backup exported.", "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const doWebImport = async () => {
    const text = await pickTextFile();
    if (text === null) return;
    const ok = await ask("Replace all current data with this backup?", {
      title: "Import backup",
      kind: "warning",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const result = webBackend().importJson(text);
      await reload();
      toast(`Imported ${result.habits} habits and ${result.completions} check-ins.`, "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    if (web) {
      await doWebImport();
      return;
    }
    const path = await open({
      title: "Import span data",
      multiple: false,
      filters: [{ name: "span backup", extensions: ["json"] }],
    });
    if (!path || typeof path !== "string") return;
    const ok = await ask("Replace all current data with this backup?", {
      title: "Import backup",
      kind: "warning",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const result = await api.importFrom(path);
      await reload();
      toast(
        `Imported ${result.habits} habits and ${result.completions} check-ins.`,
        "success",
      );
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const doBackup = async () => {
    setBusy(true);
    try {
      const path = await api.backupNow();
      toast(`Backup saved to ${path}`, "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const doImportLegacy = async () => {
    const ok = await ask(
      "Import habits and check-ins from the original span database? This replaces all current data.",
      { title: "Import original span data", kind: "warning" },
    );
    if (!ok) return;
    setBusy(true);
    try {
      const imported = await api.importLegacy();
      if (imported) {
        await reload();
        toast("Original span data imported.", "success");
      } else {
        toast("No original span data was found.", "info");
      }
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const copyDir = async () => {
    try {
      await navigator.clipboard.writeText(dataDir);
      toast("Data folder path copied.", "info");
    } catch {
      toast(dataDir, "info");
    }
  };

  return (
    <div className="page settings-page">
      <header className="page-head">
        <div className="page-head__titles">
          <span className="eyebrow">Customize span</span>
          <h1>Settings</h1>
          <p className="page-head__sub">
            {web
              ? "Your data stays in this browser unless you turn on sync."
              : "Everything stays on this device."}
          </p>
        </div>
      </header>

      <div className="settings-grid">
        <section className="panel settings-card">
          <h2>Appearance</h2>
          <p className="settings-help">Choose the energy of the interface and heatmaps.</p>
          <ThemePicker value={settings.theme} onChange={pickTheme} />
          <div className="settings-row">
            <div>
              <strong>Reduce motion</strong>
              <span>Turn off animations.</span>
            </div>
            <Toggle
              checked={settings.reduceMotion}
              onChange={(value) =>
                void saveSettings({ reduceMotion: value }).catch((error) =>
                  toast(errorMessage(error), "error"),
                )
              }
              label="Reduce motion"
            />
          </div>
        </section>

        <section className="panel settings-card settings-card--wide">
          <div className="settings-card__head">
            <div>
              <h2>Daily habits</h2>
              <p className="settings-help">
                Rename, reorder, or archive habits. Archived habits keep their history.
              </p>
            </div>
            <span className="count-pill">
              {habits.length} / {MAX_HABITS}
            </span>
          </div>

          <div className={`edit-habits ${drag ? "is-sorting" : ""}`}>
            {habits.map((habit, index) => (
              <div
                key={habit.id}
                ref={(element) => {
                  if (element) rowRefs.current.set(habit.id, element);
                  else rowRefs.current.delete(habit.id);
                }}
                className={`edit-habit ${drag?.id === habit.id ? "is-dragging" : ""}`}
                style={drag ? { transform: `translateY(${shiftFor(index)}px)` } : undefined}
              >
                <span
                  className="edit-habit__grip"
                  onPointerDown={(event) => startDrag(event, habit.id, index)}
                  onPointerMove={moveDrag}
                  onPointerUp={() => endDrag(true)}
                  onPointerCancel={() => endDrag(false)}
                  title="Drag to reorder"
                >
                  <GripVertical size={14} />
                </span>
                <input
                  value={drafts[habit.id] ?? habit.name}
                  maxLength={80}
                  onChange={(event) =>
                    setDrafts((current) => ({ ...current, [habit.id]: event.target.value }))
                  }
                  onBlur={() => void commitName(habit.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                    if (event.key === "Escape") {
                      setDrafts((current) => ({ ...current, [habit.id]: habit.name }));
                      event.currentTarget.blur();
                    }
                  }}
                  aria-label={`Rename ${habit.name}`}
                />
                <div className="edit-habit__actions">
                  <button
                    className="icon-btn"
                    aria-label="Move up"
                    disabled={index === 0}
                    onClick={() => move(habit.id, -1)}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label="Move down"
                    disabled={index === habits.length - 1}
                    onClick={() => move(habit.id, 1)}
                  >
                    <ArrowDown size={14} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={`Archive ${habit.name}`}
                    onClick={() => void archive(habit.id)}
                  >
                    <Archive size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {habits.length < MAX_HABITS ? (
            <form className="add-habit" onSubmit={(event) => void submitHabit(event)}>
              <input
                value={newHabit}
                maxLength={80}
                onChange={(event) => setNewHabit(event.target.value)}
                placeholder="Habit name"
                aria-label="New habit name"
              />
              <button className="btn primary small" type="submit" disabled={!newHabit.trim()}>
                <Plus size={14} /> Add
              </button>
            </form>
          ) : (
            <p className="settings-help">Ten is the limit. Archive one to add another.</p>
          )}

          {archived.length ? (
            <div className="archived">
              <h3>Archived</h3>
              {archived.map((habit) => (
                <div key={habit.id} className="archived__row">
                  <span>{habit.name}</span>
                  <div>
                    <button
                      className="btn ghost small"
                      onClick={() => void restoreHabit(habit.id)}
                    >
                      <RotateCcw size={13} /> Restore
                    </button>
                    <button
                      className="icon-btn danger"
                      aria-label={`Delete ${habit.name}`}
                      onClick={() => void remove(habit.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        <section className="panel settings-card">
          <h2>Profile</h2>
          <p className="settings-help">Used to draw your projected span and weeks.</p>
          <label className="field">
            <span>Birth date</span>
            <input type="date" value={birth} max={todayISO()} onChange={(event) => setBirth(event.target.value)} />
          </label>
          <label className="field">
            <span>Expected age</span>
            <input
              type="number"
              min={1}
              max={150}
              value={lifespan}
              onChange={(event) => setLifespan(event.target.value)}
            />
          </label>
          <label className="field">
            <span>Week starts on</span>
            <select
              value={weekStart}
              onChange={(event) => setWeekStart(Number(event.target.value) === 0 ? 0 : 1)}
            >
              <option value={1}>Monday</option>
              <option value={0}>Sunday</option>
            </select>
          </label>
          <button className="btn primary small" onClick={() => void saveProfile()}>
            <Check size={14} /> Save profile
          </button>
        </section>

        <section className="panel settings-card">
          <h2>{desktop ? "Reminders & startup" : "Reminders"}</h2>
          <div className="settings-row">
            <div>
              <strong>
                <Bell size={14} /> Daily reminder
              </strong>
              <span>
                Show a notification at this time if a habit is not complete.
                {web ? " This works only while span is open in a browser tab." : ""}
              </span>
            </div>
            <Toggle
              checked={settings.reminderEnabled}
              onChange={(value) => void toggleReminder(value)}
              label="Daily reminder"
            />
          </div>
          <label className="field field--inline">
            <span>Reminder time</span>
            <input
              type="time"
              value={settings.reminderTime}
              disabled={!settings.reminderEnabled}
              onChange={(event) =>
                void saveSettings({ reminderTime: event.target.value }).catch((error) =>
                  toast(errorMessage(error), "error"),
                )
              }
            />
          </label>
          {desktop ? (
            <>
              <div className="settings-row">
                <div>
                  <strong>
                    <Power size={14} /> Launch at login
                  </strong>
                  <span>Start span when you sign in.</span>
                </div>
                <Toggle
                  checked={launchAtLogin}
                  onChange={(value) => void toggleAutostart(value)}
                  label="Launch at login"
                />
              </div>
              <div className="settings-row">
                <div>
                  <strong>Minimize to tray</strong>
                  <span>When you close the window, span stays in the tray and reminders continue.</span>
                </div>
                <Toggle
                  checked={settings.minimizeToTray}
                  onChange={(value) =>
                    void saveSettings({ minimizeToTray: value }).catch((error) =>
                      toast(errorMessage(error), "error"),
                    )
                  }
                  label="Minimize to tray"
                />
              </div>
            </>
          ) : null}
        </section>

        {web && syncAvailable() ? <SyncCard /> : null}

        <section className="panel settings-card settings-card--wide">
          <div className="settings-card__head">
            <div>
              <h2>Data</h2>
              <p className="settings-help">
                {web
                  ? "Exports are JSON files that the desktop app can also import. If you clear the browser data, you lose the data in this browser. Export a backup from time to time."
                  : "Exports are JSON files. span makes a backup each day and keeps the last 14."}
              </p>
            </div>
            <Database size={18} className="muted-icon" />
          </div>

          <div className="data-actions">
            <button className="btn ghost" disabled={busy} onClick={() => void doExport()}>
              <Download size={15} /> Export backup
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => void doImport()}>
              <Upload size={15} /> Import backup
            </button>
            {web ? null : (
              <button className="btn ghost" disabled={busy} onClick={() => void doBackup()}>
                <HardDriveDownload size={15} /> Backup now
              </button>
            )}
            {legacyAvailable ? (
              <button className="btn ghost" disabled={busy} onClick={() => void doImportLegacy()}>
                <Database size={15} /> Import original span data
              </button>
            ) : null}
          </div>

          {web ? null : (
            <div className="data-path">
              <span>{dataDir}</span>
              <button className="icon-btn" aria-label="Copy data folder" onClick={() => void copyDir()}>
                <Copy size={13} />
              </button>
            </div>
          )}
        </section>

        <section className="panel settings-card settings-card--wide about">
          <div>
            <h2>span 0.1.0</h2>
            <p className="settings-help">
              {web
                ? "A habit tracker. Your data stays in this browser. If you sign in, span keeps a copy in the cloud to sync your devices. There is no telemetry."
                : "A habit tracker. All data stays on this device. There is no account, cloud sync, or telemetry. Built with Tauri, React, and SQLite."}
            </p>
          </div>
          <span className="about__badge">{web ? "Local first" : "Local only"}</span>
        </section>
      </div>
    </div>
  );
}

const SYNC_LABELS: Record<SyncStatus, string> = {
  off: "Off",
  "signed-out": "Off",
  connecting: "Connecting…",
  syncing: "Syncing…",
  synced: "Up to date",
  offline: "Offline. Changes sync when you connect.",
  error: "Stopped",
};

/** Web app only: sign in with Google to sync between devices. */
function SyncCard() {
  const { status, email, error } = useSync();
  const toast = useApp((state) => state.toast);
  const [busy, setBusy] = useState(false);
  const signedIn = email !== null && status !== "signed-out";

  const doSignIn = async () => {
    setBusy(true);
    try {
      await signIn();
    } catch (failure) {
      toast(errorMessage(failure), "error");
    } finally {
      setBusy(false);
    }
  };

  const doSignOut = async () => {
    const ok = await ask("Sign out? The data stays in this browser, but it does not sync.", {
      title: "Sign out",
    });
    if (!ok) return;
    try {
      await signOut();
      toast("Signed out. Sync is off.", "info");
    } catch (failure) {
      toast(errorMessage(failure), "error");
    }
  };

  return (
    <section className="panel settings-card settings-card--wide">
      <div className="settings-card__head">
        <div>
          <h2>Sync</h2>
          <p className="settings-help">
            {signedIn
              ? "Your habits, check-ins, notes and settings sync with each browser where you sign in."
              : "Sign in with Google to use span on more than one device. The data in this browser merges with the data in your account."}
          </p>
        </div>
        <Cloud size={18} className="muted-icon" />
      </div>
      {signedIn ? (
        <div className="settings-row">
          <div>
            <strong>{email}</strong>
            <span>{error ?? SYNC_LABELS[status]}</span>
          </div>
          <button className="btn ghost small" onClick={() => void doSignOut()}>
            <LogOut size={14} /> Sign out
          </button>
        </div>
      ) : (
        <div className="data-actions">
          <button className="btn primary" disabled={busy} onClick={() => void doSignIn()}>
            <Cloud size={15} /> {busy ? "Signing in…" : "Sign in with Google"}
          </button>
        </div>
      )}
    </section>
  );
}
