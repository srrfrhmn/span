# span

A habit tracker for Windows, iPhone and the web. Check in on a few habits once
a day and watch the month fill in. The desktop and iPhone apps keep everything
on your own device — no account, no cloud, no telemetry. The web app keeps your
data in the browser, and can sync it if you sign in with Google.

![The Today page: five habits, one with three subtasks, and the progress of the day](docs/screenshots/today.png)

## Features

- **Today** — one tap per habit. Give a habit subtasks, and it is complete only
  when all of them are ticked. A week strip, day notes, momentum and streaks.
- **Month / Year / Life** — heatmaps from a single day out to your whole life in
  weeks. Select a cell to open that day.
- **Settings** — add, rename, reorder and archive habits. Six themes, including
  a light "Paper" theme. Daily reminders, and import and export of your data.
- **Keyboard** — `←` and `→` move between days, and `T` goes back to today.
- **Windows** — a frameless window, close to the system tray, launch at login
  and automatic backups.

<p>
  <img src="docs/screenshots/month.png" width="49%" alt="The Month page: each day of November with the number of habits complete">
  <img src="docs/screenshots/year.png" width="49%" alt="The Year page: a heatmap of each day of 2026">
</p>
<p>
  <img src="docs/screenshots/life.png" width="49%" alt="The Life page: each week of a life of 85 years">
  <img src="docs/screenshots/today-paper.png" width="49%" alt="The Today page in the light Paper theme">
</p>

## Get span

<img src="docs/screenshots/phone.png" width="220" align="right" alt="The web app on a phone">

- **Web:** open <https://srrfrhmn.github.io/span/>. Nothing to install. On a
  phone, add it to the home screen to use it like an app.
- **Windows:** download the installer from the
  [latest release](https://github.com/srrfrhmn/span/releases/latest). It installs
  for your user only and needs no administrator rights. New features come to
  the web app first, so a release can be older than the web app.
- **iPhone:** the app is not in the App Store. Use the web app on your iPhone.

## Your data

- **Windows:** your data stays on your computer, in
  `%APPDATA%\span\span-v2.db`. Each day you open span, it writes a backup to
  the `backups` folder next to it. It keeps the last 14. If you used the original span app,
  the first start offers to import its history. The old file does not change.
- **Web:** your data stays in the browser. No account is necessary. To use the
  same data on more devices, sign in with Google during setup or in Settings.
  span then keeps a copy in the cloud (Firebase) that only your account can
  read.
- **Move data between apps:** export a backup in Settings, then import it in
  the other app. An import replaces all the data in that app.
- **No telemetry:** span sends no usage data anywhere.

### Limits of the web app

- Reminders work only while span is open in a browser tab.
- If you clear the browser data and do not sign in, your data is lost. Export a
  backup from time to time.
