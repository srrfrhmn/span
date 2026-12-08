# span web app

The web app is the same React app as the desktop app, built for a browser.
GitHub Pages hosts it for free at `https://srrfrhmn.github.io/span/`.

- **Data:** the browser keeps it in local storage, under the key
  `span.web.data.v1`. No sign-in is necessary.
- **Sync (optional):** sign in with Google during setup or in Settings. Firebase
  Auth does the sign-in, and Firestore keeps a copy of the data. Both are free on
  the Firebase Spark plan. If the build has no Firebase config, the app has no
  sync and shows no sign-in.

## Turn on GitHub Pages (one time)

1. In the repository on GitHub, go to **Settings → Pages**.
2. For **Source**, select **GitHub Actions**.
3. Push to `main`, or run the **Deploy web app** workflow from the Actions tab.

The workflow (`.github/workflows/web.yml`) runs lint and the tests, builds
`desktop/dist-web`, and publishes it.

## Turn on sync (one time)

1. Go to <https://console.firebase.google.com> and add a project. You do not
   need Google Analytics. The project stays on the free Spark plan.
2. **Build → Authentication → Get started → Sign-in method:** enable
   **Google** and set the support email.
3. **Authentication → Settings → Authorized domains:** add `srrfrhmn.github.io`.
   (`localhost` is there already.)
4. **Build → Firestore Database → Create database:** select production mode and
   a location near you.
5. **Firestore → Rules:** replace the rules with the contents of
   [`firestore.rules`](firestore.rules), then select **Publish**. These rules let
   each user read and write only their own data. The deploy does not publish
   them. If you change the file, publish it again here.
6. **Project settings → General → Your apps:** add a web app (`</>`). You do not
   need Firebase Hosting. Copy the `firebaseConfig` values and write them as
   JSON on one line, for example:

   ```json
   {"apiKey":"…","authDomain":"…","projectId":"…","storageBucket":"…","messagingSenderId":"…","appId":"…"}
   ```

7. On GitHub, go to **Settings → Secrets and variables → Actions → Variables**
   and add the repository variable `FIREBASE_CONFIG` with that JSON.
8. Run the **Deploy web app** workflow again.

The Firebase web config is not a secret. Google puts it in every page that
uses Firebase. The Firestore rules protect the data.

## Run it on your computer

```bash
cd desktop
npm install
npm run dev            # open http://localhost:1420 in a browser
npm run lint           # ESLint and Prettier for the web layer
npm test               # includes the web backend and sync merge tests
npm run build:web      # production build in dist-web/
```

To test sync on your computer, put the config in `desktop/.env.local` (git
ignores it):

```
VITE_FIREBASE_CONFIG={"apiKey":"…","projectId":"…", …}
```

## How sync works

- `src/lib/web/doc.ts` stores each value as a record with a time stamp. A
  delete is a record too. Two copies merge record by record: the later record
  wins. Thus changes from two devices, made offline, both stay.
- Records are in shards: `meta` (habits, subtasks and settings) and one shard
  for each month (check-ins, ticked subtasks, targets, notes). Each shard is one Firestore document at
  `users/{uid}/span/{shard}`.
- The copy in the browser is the main copy. `src/lib/web/sync.ts` merges each
  change from Firestore into it, then sends up the records that are newer here.
- Tabs of the same browser merge each other's changes too.
- After sign-in, a message confirms the account. The Sync card in Settings shows
  the account and the state: Syncing, Up to date, Offline, or the error that
  stopped sync. During setup, if the account's data finished setup on another
  device, span leaves setup by itself when that data arrives.

## Code

The paths are in `desktop/`.

| File | Contents |
| --- | --- |
| `src/lib/web/backend.ts` | The web version of `db.rs`: the same commands, results and error messages |
| `src/lib/web/doc.ts` | Stamped records in shards, merge, and local storage |
| `src/lib/web/index.ts` | `webApi()`, which `ipc.ts` uses as `api` in a browser |
| `src/lib/web/sync.ts` | Google sign-in and Firestore sync. The state is a union: signed out, signed in or error. |
| `src/components/SyncSignIn.tsx` | The sign-in button, and the sign-in step of setup |

## Limits

- Reminders work only while span is open in a browser tab.
- If you clear the browser data and do not use sync, the data is lost. Export
  a backup from time to time. The desktop app can import it.
- The desktop and iOS apps do not sync. Move data between them and the web app
  with an exported backup.
