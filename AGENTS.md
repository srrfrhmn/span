# AGENTS.md

Instructions for coding agents that work on span.

## What span is

span is a local-only habit tracker. It has no account, no cloud and no telemetry.
One code base in `desktop/` makes the Windows desktop app and the iOS app.

- **Frontend:** React 19, Zustand, Vite 7, TypeScript. Code is in `desktop/src/`.
- **Backend:** Rust and Tauri 2, with SQLite through `rusqlite`. Code is in `desktop/src-tauri/src/`.
- **iOS project:** the generated Xcode project is in `desktop/src-tauri/gen/apple/` and is committed. Build output and `Externals/` are ignored.

## Layout

| Path | Contents |
| --- | --- |
| `desktop/src/views/` | One file per screen: Today, Month, Year, Life, Settings, Onboarding |
| `desktop/src/state/store.ts` | The Zustand store. All data goes through it. |
| `desktop/src/lib/ipc.ts` | Typed wrappers for every Rust command |
| `desktop/src/lib/reminders.ts` | Plans the scheduled iOS reminders (pure, tested) |
| `desktop/src/hooks/useReminder.ts` | Desktop: checks every minute. Mobile: schedules 14 days ahead. |
| `desktop/src/styles/` | `tokens.css` (themes, base) and `app.css` (layout, mobile shell, phone width) |
| `desktop/src-tauri/src/db.rs` | Database, migrations, export and import, backups |
| `desktop/src-tauri/src/commands.rs` | Tauri commands |
| `desktop/src-tauri/src/lib.rs` | App setup, plugins, `generate_handler!` |
| `desktop/src-tauri/tauri.ios.conf.json` | iOS bundle ID `com.srrf.span` and the signing team |

## Commands

Run these from `desktop/`:

```bash
npm install
npm run tauri dev        # desktop app with hot reload
npx tsc --noEmit         # type check
npm test                 # Vitest
(cd src-tauri && cargo test)
npm run build            # frontend production build
```

Run all of the checks before you commit.

## Rules

- **Schema changes:** put them in `migrate()` in `db.rs`. The database is at version 2.
- **New Rust commands:** add each one to `generate_handler!` in `lib.rs` and add a matching call in `ipc.ts`.
- **Desktop-only code:** put it under `#[cfg(desktop)]` in Rust. In React, put it behind the store's `desktop` flag. The tray, autostart and window-state plugins exist only on the desktop.
- **Mobile-only CSS:** put it under `html[data-shell="mobile"]`. The store sets `data-shell` from the backend's platform. Phone-width layout is under `@media (max-width: 700px)`.
- **Bundle IDs:** desktop keeps `com.span.habits`. Do not change it, because Windows installer upgrades depend on it. iOS uses `com.srrf.span` from `tauri.ios.conf.json`.
- **UI text:** follow ASD-STE100 style. Use short sentences, active voice and plain words. End error messages with a full stop.
- **Terms:** use Settings, complete day, habit, check-in and archive.

## iOS notes

- **Safe areas:** `lib.rs` sets the web view's `contentInsetAdjustmentBehavior` to never at startup, so the page fills the screen. The CSS adds the safe-area space with `env(safe-area-inset-*)`. Do not remove either part, or a gap or an overlap appears.
- **Text fields:** must be at least 16px on mobile, or iOS zooms in.
- **Reminders:** the app cannot run in the background on iOS. It schedules one notification per day for the next 14 days, with ID `yyyymmdd`. It plans them again when data or settings change and when the app comes to the front.
- **Export:** iOS cannot write to the file that a save dialog picks. The app writes the backup to its Documents folder with `export_to_documents`, then the save dialog copies it.
- **Import:** the iOS file picker can return a `file://` URL. `picked_path` in `db.rs` turns it into a path.
- **Testing:** the simulator does not show all layout bugs. Check layout changes on a real iPhone.

## Building for iPhone

The build Mac is an Intel MacBook Pro, so it can use Xcode 26.x and not Xcode 27. It uses a free Apple ID, so an install stops opening after 7 days and must be installed again.

```bash
npx tauri ios build --export-method debugging --ci
xcrun devicectl list devices
xcrun devicectl device install app --device <id> src-tauri/gen/apple/build/arm64/span.ipa
```

- Quit Xcode before you build. Xcode writes its own version of the project files.
- The phone must be unlocked for the install.
- `tauri ios` looks for `pod` and `idevicesyslog`. They are not installed on this Mac. For a build without a device log, empty placeholder scripts on `PATH` are enough.

## Git

- Work on a branch, open a pull request, and merge it with a merge commit.
- CI (`.github/workflows/build.yml`) runs only on `v*` tags, and it builds the Windows installer.
