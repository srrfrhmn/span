# AGENTS.md

Instructions for coding agents that work on span.

## What span is

span is a local-first habit tracker with no telemetry.
One code base in `desktop/` makes the Windows desktop app, the iOS app and the web app.
The desktop and iOS apps are local only. The web app keeps data in the browser and
can sync through Firebase if the user signs in with Google (see `web/README.md`).

- **Frontend:** React 19, Zustand, Vite 7, TypeScript. Code is in `desktop/src/`.
- **Backend:** Rust and Tauri 2, with SQLite through `rusqlite`. Code is in `desktop/src-tauri/src/`.
- **Web app:** the same frontend in a browser. `ipc.ts` sends each command to `desktop/src/lib/web/` in place of Rust. GitHub Pages hosts it.
- **iOS project:** the generated Xcode project is in `desktop/src-tauri/gen/apple/` and is committed. Build output and `Externals/` are ignored.

## Layout

| Path | Contents |
| --- | --- |
| `desktop/src/views/` | One file per screen: Today, Month, Year, Life, Settings, Onboarding |
| `desktop/src/state/store.ts` | The Zustand store. All data goes through it. |
| `desktop/src/lib/ipc.ts` | Typed wrappers for every Rust command. `api` is these in the app and `webApi()` in a browser. |
| `desktop/src/lib/web/index.ts` | `webApi()`, the one `WebBackend` on local storage, and the merge of changes from other tabs |
| `desktop/src/lib/web/backend.ts` | The web version of `db.rs`, on mergeable records (tested) |
| `desktop/src/lib/web/doc.ts` | Web data: stamped records, shards, merge, local storage |
| `desktop/src/lib/web/sync.ts` | Optional Google sign-in and Firestore sync. Its state is a union: signed out, signed in, or error. |
| `desktop/src/lib/platform.ts` | `web`: a constant, true in a browser |
| `desktop/src/lib/notify.ts`, `dialogs.ts` | Tauri or browser versions of notifications, dialogs and files |
| `desktop/src/components/SyncSignIn.tsx` | The Google sign-in button, and the sign-in step of setup |
| `desktop/src/components/HabitRow.tsx` | A habit on the Today page, with its subtasks and the subtask editor |
| `desktop/src/lib/reminders.ts` | Plans the scheduled iOS reminders (pure, tested) |
| `desktop/src/hooks/useReminder.ts` | Desktop and web: checks every minute. iOS: schedules 14 days ahead. |
| `desktop/src/styles/` | `tokens.css` (themes, base) and `app.css` (layout, mobile shell, phone width) |
| `desktop/src-tauri/src/db.rs` | Database, migrations, export and import, backups |
| `desktop/src-tauri/src/commands.rs` | Tauri commands |
| `desktop/src-tauri/src/lib.rs` | App setup, plugins, `generate_handler!` |
| `desktop/src-tauri/tauri.ios.conf.json` | iOS bundle ID `com.srrf.span` and the signing team |
| `desktop/eslint.config.js`, `desktop/.prettierrc` | Strict lint and formatting for the web layer |
| `web/` | Web app setup guide and Firestore rules |
| `README.md` | For users: what span does, how to get it, and where the data is |
| `desktop/README.md` | For developers: how to run, build and test span |
| `docs/screenshots/` | The screenshots in `README.md` |

## Commands

Run these from `desktop/`:

```bash
npm install
npm run tauri dev        # desktop app with hot reload
npx tsc --noEmit         # type check
npm run lint             # strict ESLint and Prettier for the web layer (eslint.config.js)
npm test                 # Vitest
(cd src-tauri && cargo test)
npm run build            # frontend production build
npm run build:web        # web app build in dist-web/
npm run dev              # also serves the web app at http://localhost:1420
```

Run all of the checks before you commit.

## Rules

- **Schema changes:** put them in `migrate()` in `db.rs`. The database is at version 3.
- **New Rust commands:** add each one to `generate_handler!` in `lib.rs`, add a matching call in `ipc.ts`, and add the same method to `webApi` in `lib/web/index.ts`. TypeScript reports a missing one.
- **Backend logic:** `db.rs` and `lib/web/backend.ts` must give the same results and error messages. Change both, and test both.
- **New settings:** add each one to `Settings` in `ipc.ts`, to `db.rs`, and to the `SETTINGS` table in `backend.ts`. The table gives its storage key, its default and its error message.
- **Web data:** never save a default value with a new stamp: it would win over real values from other devices. Seed with stamp `1`, as `seedDefaults` does. A delete is a record with `v: null` (`false` for a check-in or a ticked subtask), never a removed key.
- **Web data format:** the web app is live. Its local storage key `span.web.data.v1` and the Firestore documents at `users/{uid}/span/{shard}` hold real data. Do not change their format without a migration.
- **Web layer code:** it must pass `npm run lint`. Format it with `npx prettier --write <file>`. Add a new web file to `WEB_LAYER` in `eslint.config.js` and to the Prettier list in the `lint` script.
- **Firestore rules:** the deploy does not publish `web/firestore.rules`. After you change the file, publish it in the Firebase console.
- **Tauri plugins:** do not call them directly from views. Use `lib/notify.ts` and `lib/dialogs.ts`, or check `web` from `lib/platform.ts` first.
- **Desktop-only code:** put it under `#[cfg(desktop)]` in Rust. In React, put it behind the store's `desktop` flag. The tray, autostart and window-state plugins exist only on the desktop.
- **Mobile-only CSS:** put it under `html[data-shell="mobile"]`. The store sets `data-shell` from `web` and the backend's platform. The web app uses `html[data-shell="web"]`: no titlebar, and touch rules under `@media (pointer: coarse)`. Phone-width layout is under `@media (max-width: 700px)`.
- **Bundle IDs:** desktop keeps `com.span.habits`. Do not change it, because Windows installer upgrades depend on it. iOS uses `com.srrf.span` from `tauri.ios.conf.json`.
- **UI text:** follow ASD-STE100 style. Use short sentences, active voice and plain words. End error messages with a full stop.
- **Terms:** use Settings, complete day, habit, check-in, subtask and archive.
- **README.md:** it is for users. Write only about the product there. Put notes for developers in `desktop/README.md`, `web/README.md` or this file.
- **Screenshots:** take them from the web app (`npm run dev`) at 1280×800 and a device scale of 2, and the phone one at 390×844. Use sample data, never real data.
- **Subtasks:** a habit with subtasks is checked in only when all of its subtasks are ticked, and `toggle` refuses it. The check-in is still a normal row in `completions`, so counts, streaks and stats do not change. Adding or deleting a subtask updates only today's check-in.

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
- `.github/workflows/web.yml` runs on each push to `main` that changes the frontend. It runs lint and the tests, builds the web app and deploys it to GitHub Pages. The repository variable `FIREBASE_CONFIG` turns on sync.
