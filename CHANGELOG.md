# Changelog

All notable changes to A/L Mastermind are listed here. The version number is kept in
`assets/js/config.js` (`version`) and in `sw.js` (`VERSION`); change both on every release.

## [9.0.0] - 2026-12-20

A full quality pass: login and data-loading bugs fixed, the AI coach moved to supported Gemini
models, retired features removed, and the project reorganised into a maintainable structure.

### Fixed
- **Signed-in students were sent back to the login screen.** `updateCoreStats()` wrote to a
  "recall" card that another script deleted at runtime. The resulting error was handled by
  re-showing the login screen. The same error also broke saving or deleting a paper, saving the
  profile and logging out. All element writes in that code path are now null-safe, and a rendering
  problem after sign-in can no longer undo the sign-in.
- **AI coach used a retired model.** `gemini-2.5-flash` was shut down on 1 December 2026. The app now
  tries `gemini-3.8-flash`, `gemini-3.6-flash` and `gemini-3.5-flash-lite` in order and remembers the
  one that works. Requests no longer send `candidateCount` (rejected by Gemini 3) or `temperature`
  (ignored by Gemini 3), and adjacent chat turns from the same role are merged.
- **AI answers mangled maths.** Any "- " was turned into a bullet, so `v - u` became `v • u`, and
  asterisks could break multiplication. Markdown is now applied only at line starts and never inside
  `$...$`, `$$...$$`, `\(...\)` or `\[...\]`.
- **"Today", "Overdue" and "Next" in the task planner used the UTC date.** They were wrong for several
  hours a day in Sri Lanka (UTC+5:30). They now use the device's local date.
- **A stale "No tasks configured" message stayed above real tasks.** The empty-state text now carries
  the attribute the cleanup code looks for, and explains what to do next.
- **New Google sign-ins never saw the profile setup.** A later hardening layer replaced the data loader
  and dropped the first-sign-in check, so new users silently inherited a default profile.
- **Sign-out left data behind.** It now pushes queued offline changes first, then clears the saved
  Gemini key, the AI chat history and the chat view.
- The Home dashboard no longer shows empty grid columns where the recall cards used to be.

### Changed
- Project split from one 378 KB `index.html` into `index.html`, `assets/css/` and `assets/js/`
  (same load order, same behaviour). Backups moved to `archive/`.
- Supabase settings and the Gemini model list moved to `assets/js/config.js`.
- Home gets an **Up next** card listing the next pending tasks.
- Library versions pinned: Tailwind 3.4.17, KaTeX 0.16.47 (was 0.16.9), Chart.js 4.x (was unpinned).
  Libraries load with `defer`, so the page paints sooner.
- Service worker rewritten: precaches the app shell and now also caches the CDN libraries, so offline
  mode is styled and functional. Pages are fetched network-first, files stale-while-revalidate.
  A notice appears when a new version is ready.
- Manifest: correct 192/512 px icons, a separate maskable icon, a stable `id`, `orientation: any`.
  Real favicons and a 180 px Apple touch icon replace the 346 KB PNG that was named `.ico`.
- Theme colour is consistent between the page and the manifest (`#0f172a`).
- The "Next:" line in the task planner and the new Home card say "Today", "Tomorrow" or "Mon 21 Dec" instead of an ISO date.
- `supabase/rls.sql` can be re-run safely, restricts policies to signed-in users and uses
  `(select auth.uid())`. `supabase/schema.sql` documents the tables.

### Added
- Accessibility: skip link, visible keyboard focus, dialog roles, a live region for toasts, labelled
  password toggles, `color-scheme: dark` for native controls.
- Meta description, Apple web-app tags and a `<noscript>` message.

### Removed
- The retired Recall Planner (tab, home cards, code) and the Classes code that no longer had any UI.
  About 1,100 lines of JavaScript (a quarter of the two main scripts) and the markup that went with
  them, including duplicate implementations that were overridden at load time. Existing `classes`
  and `recalls` tables and their data are untouched.
- A 60-second timer that called no-op session checks, and a `beforeunload` listener that blocked the
  browser's back/forward cache.
- A hard-coded personal name used as the default profile.
