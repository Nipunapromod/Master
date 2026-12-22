# A/L Mastermind

A study dashboard for Sri Lankan G.C.E. Advanced Level students. Log practice-paper marks, see how
they trend, plan tasks, estimate a Z-score against district cut-offs and ask an AI coach for help in
English or Sinhala. It installs as an app and keeps working offline.

Version 9.1.0 · no build step · static files only

## Features

- **Marks tracker.** Log papers for Combined Maths, Chemistry and Physics, with absences. Averages,
  A/L grade letters, zoomable trend charts and automatic insights.
- **Cut-off estimator.** Estimated Z-score, district tier and admission chance for the chosen district
  and course.
- **Task planner.** Deadlines and time slots, search, filter and sort. Changes are saved on the device
  first and synced to the cloud when a connection is available. The Home page shows the next pending
  tasks.
- **AI study coach.** Gemini-powered, English and Sinhala, maths rendered with KaTeX. It can use the
  student's own marks and tasks as context.
- **Motion and polish.** Tab changes slide and cross-fade, the navigation indicator glides between items, numbers count up, each subject card draws its mark trend, and finishing a task fires a synapse burst. All of it switches off for `prefers-reduced-motion`.
- **Focus timer.** A Pomodoro-style timer (25 / 5 / 15 minutes) with a progress ring. It survives reloads and sleeping tabs and shows a small pill while it runs. Open it from the Home card or the command palette.
- **Installable and offline-ready.** Service worker, manifest, command palette (`Ctrl/Cmd + K`),
  keyboard-friendly dialogs and reduced-motion support.

## Tech stack

| Area | Choice |
| --- | --- |
| UI | HTML, Tailwind CSS 3.4.17 (Play CDN), Font Awesome 6.4 |
| Charts and maths | Chart.js 4 with chartjs-plugin-zoom 2.0.1 and Hammer.js 2.0.8, KaTeX 0.16.47 |
| Backend | Supabase (Auth, Postgres, Row Level Security) via `@supabase/supabase-js` 2 |
| AI | Google Gemini API, called directly from the browser with the student's own key |

## Project structure

```
index.html                  App shell: markup, pinned libraries, script order
manifest.json               PWA manifest
sw.js                       Service worker
assets/css/app.css          Application styles (load before Tailwind's utilities)
assets/css/polish.css       Late overrides (load after Tailwind's utilities)
assets/css/motion.css       Motion and interaction styles (loaded last)
assets/js/config.js         Runtime configuration: Supabase and Gemini models
assets/js/tailwind.config.js  Tailwind theme
assets/js/ui-helpers.js     Alert modal, password toggle
assets/js/app-core.js       Auth, profile, marks tracker, AI coach, navigation
assets/js/app-stability.js  Task planner, offline sync queue, hardened data loading
assets/js/app-enhancements.js  Toasts, command palette, install prompt, drafts, SW registration
assets/js/motion.js         Motion engine: tab transitions, nav indicator, count-up, ripple, tilt
assets/js/visuals.js        Synapse bursts, subject trend lines, sign-in neural field
assets/js/focus-timer.js    Focus timer
icons/                      App icons, maskable icon, favicons
supabase/schema.sql         Database tables
supabase/rls.sql            Row Level Security policies
archive/                    Earlier versions, for reference only
```

The script order in `index.html` matters. `app-core.js` calls several functions (`loadCloudData`,
`checkSessionStatus`, `renderTasks`, `saveProfile` and others) that `app-stability.js` defines when it
loads (see the `window.*` assignments at the end of that file), so keep the two files together and in
this order.

## Set up your own copy

1. **Create a Supabase project** at <https://supabase.com>.
2. **Create the tables.** In the SQL editor run `supabase/schema.sql`, then `supabase/rls.sql`. Both
   are safe to run again.
3. **Configure sign-in.** Under *Authentication*, enable Email and, if you want it, Google. Add your
   site URL and every address you serve the app from (for example `http://localhost:8080` and your
   production URL) to the redirect URLs.
4. **Point the app at your project.** Edit `assets/js/config.js` and set `supabaseUrl` and
   `supabaseAnonKey`. The anon key is public by design. Row Level Security is what keeps each
   student's rows private, so never skip step 2. Never put a `service_role` key in this repository.
5. **Run it locally.**
   ```
   python3 -m http.server 8080
   ```
   Open <http://localhost:8080>. Service workers only run on `localhost` or HTTPS, not on `file://`.
6. **Deploy.** Upload the folder to any static host (GitHub Pages, Netlify, Cloudflare Pages, Vercel).

## Motion and accessibility

Everything that moves lives in `motion.js`, `visuals.js`, `focus-timer.js` and `motion.css`, and the easing curves are CSS variables at the top of `motion.css`.

- Tab changes from the navigation use the View Transitions API where the browser supports it. Other browsers, and tab changes triggered from code, get a short slide-in instead.
- With `prefers-reduced-motion` the app keeps every state and drops the movement: no transitions, no count-up, no bursts, and a still picture behind the sign-in card.
- The sign-in neural field and the bursts stop drawing when the tab is hidden, and the neural field stops completely once the student is signed in.

## AI coach

Each student pastes a free Google AI Studio key in *Settings*, or you set `geminiProxyUrl` in
`config.js` to your own server-side proxy so students need no key.

`geminiModels` in `config.js` lists the models to try, best first. If one is retired or rate limited the
app moves to the next and remembers the one that worked. Google retires models regularly, so check
<https://ai.google.dev/gemini-api/docs/deprecations> a couple of times a year and update the list.
Gemini 3 models ignore `temperature` and reject `candidateCount`, so the app sends neither.

## Offline use and updates

- Pages are fetched network-first, with the saved copy as a fallback.
- Your own files and the CDN libraries are served from cache and refreshed in the background.
- **When you change any file, change `VERSION` in `sw.js`** (and `version` in `config.js`). Installed
  copies then drop their old caches and show a "new version is ready" notice.
- To reset a device completely: browser settings, site data, clear.

## Data and privacy

| What | Where |
| --- | --- |
| Profile, marks, tasks | Supabase tables `profiles`, `papers`, `tasks`, readable only by their owner |
| Task cache and queued offline changes | `localStorage`, key `almastermind:stability:v2:<user id>` |
| Gemini key | `profiles.gemini_api_key` and `localStorage` |
| AI chat history | `localStorage`, this device only |

Signing out clears the Gemini key and chat history from the device. The key is stored in plain text in
the student's own row, protected by Row Level Security. For stronger isolation use `geminiProxyUrl`.

## Troubleshooting

- **Back at the login screen after signing in.** Open the browser console and look for
  *Dashboard refresh failed after the session was restored*. It names the element or call that failed.
- **Google sign-in says `redirect_uri_mismatch` or returns to the wrong page.** Add the exact address
  you are using to Supabase's redirect URLs and to the Google OAuth client.
- **AI coach says the key was not accepted.** Paste a fresh key from Google AI Studio in *Settings*.
- **AI coach says Gemini is limiting requests.** Free keys have per-minute and per-day limits. Wait and
  retry, or add another model to `geminiModels`.
- **The page looks unstyled offline.** Open the app once while online so the service worker can cache
  the libraries.
- **Changes do not show up after a deploy.** Bump `VERSION` in `sw.js`, then refresh twice.

## Known limitations

- Tailwind runs from its Play CDN, which compiles styles in the browser. A build step that generates a
  static stylesheet would be faster and would allow a strict Content-Security-Policy.
- CDN scripts have no Subresource Integrity hashes, which need to be generated while online.
- `app-core.js` depends on functions that `app-stability.js` attaches to `window` at load time. Merging
  the two files, and dropping the `stability` prefix from names, would make the structure easier to
  follow.
