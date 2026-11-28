# Next increments for MadlibsApp

- `Madlibs/App.js` is still dead code (`package.json` `main` is `expo-router/entry`, so the
  router-based `app/` directory is the real entry point and nothing imports `App.js`).
  Deletion is deferred pending Jordan's explicit sign-off -- removing a whole file is a
  pause-and-ask trigger, so this run left it completely untouched rather than deleting it
  unilaterally.
- The `/page2` route now shows the completed story but is still literally named `page2` --
  renaming it to `/story` is a clean follow-up, deliberately deferred to avoid a
  file-rename/removal trigger in this same run.
- ~~Persist `templateId` + `answers` with `@react-native-async-storage/async-storage` and rehydrate
  through `resumeGame(id)`~~ -- done: the in-progress game is saved and restored on launch, the
  home screen shows a "Continue where you left off" card, and finished stories go into a
  "Recent stories" history capped at 10. The save/restore logic lives in `lib/persistence.js`
  (a pure, import-free module) and is covered by `npm run check`
  (`scripts/check-persistence.mjs`).
- **Important:** `@react-native-async-storage/async-storage` was only added to
  `Madlibs/package.json`'s `dependencies`; the lockfiles have not been regenerated yet. Before this builds, run
  `npx expo install @react-native-async-storage/async-storage` (or `npm install`) inside
  `Madlibs/` on a real machine and commit the resulting `Madlibs/package-lock.json` diff. Also
  check whether the root `package-lock.json` needs the same update.
- ~~Add a copy/share action on the result screen~~ -- done: "Share story" uses React Native's
  built-in `Share`. A true clipboard "copy" needs `expo-clipboard`, a new dependency -- ask
  Jordan first.
- Add `jest` + `jest-expo` (devDependencies, needs sign-off) and turn the one-off Node harnesses
  into real unit tests: this covers both `lib/story.js` (already tracked above) and the newer
  `scripts/check-persistence.mjs`, which is a zero-dependency stopgap for `lib/persistence.js`
  in the meantime.
- The wizard mount effect in `app/play/[id].js` keys off `[id, resume, blankParam]`. For any new
  entry mode, extend that branch -- don't reintroduce conditional resetting inside `startGame`,
  which must stay a hard reset.
- ~~Let a "Recent stories" entry be re-shared through `Share` or reopened read-only, rather than
  only expanding inline on the home screen.~~ -- done: see the history-detail route below.
- ~~Add a dedicated history-detail route instead of the inline expand/collapse on the home screen.~~
  -- done: `/history/[gameId]` shows the full story with Share, "Play this template again"
  (hidden when the template no longer exists), and Delete. The home screen now links to it via
  `historyHref()` instead of expanding inline.
- ~~History entries only store the finished story text, not the answers that produced it. A future
  "edit a word" or highlighted-blanks view from the history screen would need a new, versioned
  history-entry format that keeps the per-blank answers alongside the text -- today's entries
  don't have anywhere to recover them from.~~ -- done: history entries are now `v: 2` with an
  `answers` map, under the same `HISTORY_KEY` storage key (no migration, no key change). Legacy
  (no `v`, no `answers`) entries still load and render as plain text with no Remix button.
  `historyAnswers()` in `lib/persistence.js` guards against template drift -- if the template's
  text no longer matches what the saved answers would render, it falls back to legacy
  (plain-text) display rather than showing or remixing a different story than the one the player
  saved. The history-detail screen now highlights the filled-in words, lists them as chips, and
  offers "Remix this story", which loads the saved answers into a fresh game under a *new*
  gameId (`remixGame()` in `lib/game-context.js`) -- finishing the remix saves a new history
  entry and leaves the original untouched.
- Follow-up: remixing a legacy entry is impossible by design -- there are no saved answers to
  recover, only the finished text.
- Follow-up: the half-typed-draft item above (saving the wizard's in-progress, not-yet-submitted
  word) is still open.
- ~~Delete on the history-detail screen has no confirmation dialog -- it removes the entry
  immediately on tap.~~ -- done: `handleDelete` now asks for confirmation first (`Alert.alert`
  with Cancel/Delete on native, `window.confirm` on web, since react-native-web's `Alert.alert`
  is a no-op) and only calls the actual removal, now in `confirmDelete`, if the player confirms.
- ~~"Clear history" and "Discard" on the home screen had no confirmation dialog -- they wiped
  all saved stories / the in-progress game immediately on tap.~~ -- done: `app/index.js` now has
  a shared `confirmThen` helper (same `Alert.alert`/`window.confirm` pattern as the history-detail
  screen) and `handleClearHistory`/`handleDiscard` wrap `clearHistory`/`reset` behind it.
- Consider saving the wizard's half-typed draft for the current blank; right now only committed
  answers persist, so a word typed but not yet submitted is lost on relaunch.
- ~~`handleBack` in `app/play/[id].js` discarded a valid but not-yet-submitted draft when going
  back to the previous blank~~ -- fixed: it now validates the draft via `validateWord` and saves
  it with `setAnswer` before calling `goToBlank`, same-session only. This does not persist across
  app restarts -- see the "half-typed draft" item above, which is still open.
- ~~`handleNext` in `app/play/[id].js` treated any `?resume=1` as "editing one finished
  word" and completed the game after a single answer~~ -- fixed: it now checks `isComplete()`
  against the in-progress answers and, when resuming mid-game, jumps to the first still-unanswered
  blank instead of finishing early.
- Follow-up (out of scope for the fix above): devices that already hit the old bug may have
  blank-riddled ("___") entries sitting in their local "Recent stories" history from before the
  fix landed; those aren't cleaned up automatically.
- New entries are now blocked at the write side: `completeGame` in `lib/game-context.js` itself
  refuses to record an incomplete `finalAnswers` (via `isComplete()`), so this holds for any
  future caller, not just the current one. A read-side cleanup of already-stored stale entries
  was deliberately skipped: the bug window was effectively one commit, and a text-based "contains
  ___" filter would risk false positives since a player can legitimately type the literal string
  "___" as an answer -- `validateWord` in `lib/story.js` doesn't special-case it.
- Added a custom story builder: `/create` lets a player write their own Mad Libs story with
  `[noun]`-style blanks, save it on the device, and play it exactly like a built-in one. A custom
  story is parsed by `parseStorySource()` in the new `Madlibs/lib/custom-templates.js` into the
  same `{id, title, blanks, parts}` shape as `data/templates.js`, so the wizard, result screen,
  history, remix, share, and "Surprise me" all handle it unchanged. Custom templates are stored
  under `madlibs:custom-templates:v1` (`loadCustomTemplates`/`saveCustomTemplates` in
  `lib/persistence.js`, following the same parser-injected, zero-import pattern as
  `loadGame`/`saveGame`), capped at 50 (newest kept -- same "slice from the front" rule as
  `HISTORY_LIMIT`). `lookupTemplate()` in `lib/game-context.js` checks built-in templates first,
  then custom ones, and every screen that used to import the static `getTemplate` now goes
  through it instead. The home screen's "My stories" section lists custom templates with
  Play/Delete. Covered by 22 new cases in `npm run check`
  (`scripts/check-persistence.mjs`) -- parse success/errors, the "A"/"An" label rule, a
  parts-render-back-to-source roundtrip, `parseCustomTemplates` corruption handling and the
  50-cap, `mergeTemplates` collision handling, and `createGameStore`'s custom-template load/save
  round trip plus its read-failure fallback.
- The in-progress-game load order changed to fix a bug this would otherwise have introduced:
  `GameProvider`'s hydration effect now loads custom templates *before* calling `loadGame`, and
  passes `loadGame` a lookup that includes them -- otherwise an unfinished game on a custom story
  would have been silently dropped on relaunch (the old code only knew about built-in templates
  at load time). `app/play/[id].js`'s mount effect also gained `Boolean(template)` in its
  dependency array so a direct link/resume to a custom story still starts/resumes it once the
  async load resolves, and shows "Loading…" instead of "Story not found" while `ready` is still
  false. This was verified by code trace only (no device/simulator available in this environment
  to drive an actual app relaunch) -- worth a manual spot-check on a real device/simulator before
  relying on it.
- Follow-up: editing a saved custom story's title/text isn't supported yet -- only delete, or
  "Save" a new one. The builder screen has everything needed (`parseStorySource` is pure); the
  missing piece is a way to open `/create` pre-filled from an existing custom template and have
  "Save" overwrite its id (currently `addCustomTemplate` always prepends a new entry) rather than
  adding a duplicate.
- Follow-up: there's no way to export/share a custom story's *source* (title + bracketed text) so
  someone else could import it elsewhere -- only the finished, filled-in story can be shared
  (same `Share` action every template already has).
