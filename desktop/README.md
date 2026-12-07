# desktop

The code of span: the Windows desktop app, the iOS app and the web app. They
are built with Tauri 2, React 19, TypeScript, Rust and SQLite. The Rust side is
a thin command layer over SQLite (via `rusqlite`). Everything visual is React.

- [`../README.md`](../README.md): what span is, for users.
- [`../AGENTS.md`](../AGENTS.md): the layout, the commands and the rules for changes.
- [`../web/README.md`](../web/README.md): the web app, its setup and how sync works.

## Run it

Requires Node 20+, Rust (stable, MSVC toolchain on Windows) and WebView2.

```bash
cd desktop
npm install
npm run tauri dev
```

## Build an installer

```bash
cd desktop
npm run tauri build
```

Bundles land in `desktop/src-tauri/target/release/bundle/`. On Windows this is
an NSIS installer that installs per-user and needs no administrator rights. A
`v*` tag builds it in CI and publishes it as a GitHub release.

## Test

```bash
cd desktop
npx tsc --noEmit                  # type check
npm run lint                      # ESLint and Prettier for the web layer
npm test                          # frontend and web backend (Vitest)
cargo test --manifest-path src-tauri/Cargo.toml   # database + IPC layer
```

## Where the data lives

- Windows: `%APPDATA%\span\span-v2.db`
- macOS: `~/Library/Application Support/span/span-v2.db`
- Linux: `$XDG_DATA_HOME/span/span-v2.db` or `~/.local/share/span/span-v2.db`

The database is plain SQLite. Rotating JSON backups are written next to it in
`backups/`.
