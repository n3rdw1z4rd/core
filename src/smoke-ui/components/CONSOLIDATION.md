# Consolidating app components into smoke-ui components

A brief for moving the UI components that n3rdw1z4rd's apps each built for themselves into
`@n3rdw1z4rd/core/smoke-ui/components`, then switching those apps over to the shared versions.

Written 2026-12-13 for `@n3rdw1z4rd/smoke-ui-components`, from a scan of every local checkout that
depends on `@n3rdw1z4rd/smoke-ui`, after fetching each remote. Each component below was matched by
name, props and a quick look at its body, not a full read: confirm each one is generic before
moving it.

Updated the same day, when smoke-ui, smoke-ui-components and smoke-ui-node-graph moved into
`@n3rdw1z4rd/core`: the old packages are being retired, so this work now happens here. The nine
components proc-gen had already consolidated are in (see "Done" below), and then the rest of
phase 1 was built here from the apps' copies (see "Done: the rest of phase 1"). **Phase 1 is
complete;** what's left is phase 2, in each app.

## Ground rules

- **Two phases, and phase 1 is core only.** Build the components here, with tests and a demo page,
  and release a version of core. Switching each app over (phase 2) is its own change in that app's
  repo, one repo per PR.
- **Match the components' conventions:** props take `Signal`s; components return a `Node`; every
  style is a token from `tokens.ts` (a `var(--smoke-*)`), never an app's CSS class. Derived values
  are `Signal.computed`. The app copies are styled by each app's own stylesheet
  (`apparatus/src/main.css`, `voxel-crawler/src/style.css`, ...): carry the look over into tokens,
  don't copy the class names.
- **The theme comes from `ensureTheme()`,** not from importing `theme.ts`: core's modules are marked
  side-effect free, so a bundler drops import-time code. A new component that doesn't render
  through `Row` or call `injectStyle` calls `ensureTheme()` itself.
- **Extend before adding.** Several candidates are an option on a component that exists already
  (`Panel` collapsing, `ask` with fields). Keep existing props working: apps already use `Panel`,
  `Slider`, `Checkbox`, `Vec3Group`, `Docks`, `Sheet`, `Tabs`.
- **Tests and docs:** tests go in core's runner: plain logic in `src/test/` (Node), anything that
  needs a DOM in `src/test/browser/` (headless Chromium: `npm run test:browser:headless`). Document it
  in the docs site: a section on the right page under `docs/smoke-ui/`, with a live example in
  `docs/examples/` (`npm run docs`). Don't change core's version: the owner handles versions and publishing.
- **Leave game-specific UI where it is** (Minimap, Hotbar, Garage, PackScreen, the crumbledeep
  modals, HUDs).

## What the components have today

`Panel`, `Row`, `Slider` (with `format`), `Checkbox`, `Toggle`, `Choices`, `NumberField`,
`SeedField`, `Button`, `Stat`, `Section`, `Vec3Group` (sliders or `fields`), `Meter`, `Tabs`,
`Sheet`, `ask` / `confirmBox` / `alertBox` / `promptBox` (with fields), `toast`, `Icon` /
`registerIcons`, `ActionBar` / `ActionButton`, `Menu`, `Select`, `Tree`, `StatusBar`,
`BottomSheet` / `SheetGrip`, `Stick`, `PadButton`, `touchMode`, `FullscreenButton`, `PageConsole`,
`DockHost` / `Dock` / `DockLayout`, `scrubNumbers` / `stepValue` (scroll and drag on number
fields), `visibleWhen`, `setTheme` / `ensureTheme` and the tokens (now with `danger`, `success` and
`warn` colours).
See the docs site's smoke-ui pages (`docs/smoke-ui/`).

## Done: moved in from proc-gen `src/ui`

[`n3rdw1z4rd/proc-gen`](https://github.com/n3rdw1z4rd/proc-gen), branch `dev`, folder `src/ui`
(commit `b13c62d`), had merged the best version of nine candidates across the apps. They moved in
nearly as they were; each file's doc comment still names the app versions it came from.

| Component | Candidate | Made from | Changed on the way in |
|---|---|---|---|
| `Slider` | 1 | proc-gen, with crumbledeep's `format` | Replaces the old `Slider`, same props plus `format`; the range stretches to fill its row. |
| `Choices` | 2 | voxel-slasher `MoveToggle`, homepage `Seg` | `T` is taken from `signal` only (`NoInfer`), so a `Signal<'a' \| 'b'>` with literal options type-checks. |
| `Button` | 3 | proc-gen | Its `disabled` binding is released on `unmount`. |
| `Stat` | 4 | proc-gen, with crumbledeep's `color` | Generic, so a `Signal` of a string union is accepted. |
| `NumberField` | 5 | apparatus (also ng) | |
| `SeedField` | 5 | apparatus `SeedInput` | |
| `Toggle` | 7 | proc-gen, voxel-crawler `OnOff` | |
| `Section` | 8 | proc-gen, made collapsible | |
| `visibleWhen` | 9 | proc-gen, voxel-editor `show` | |

Each has browser tests (`src/test/browser/controls-tests.tsx`), and the docs' controls page
(`docs/smoke-ui/controls.md`) has them all in one live example. proc-gen should now delete its `src/ui` and import these (phase 2).

Also in proc-gen, for candidate 4: `src/common/scene.tsx` has `createPerfOverlay`, a corner readout
that folds to one line (fps, frame time, draw calls, triangles) and unfolds to a table, remembering
which in `localStorage`. Its numbers are three.js-specific, but the folding readout itself is
generic, and could become a component here.

## Done: the rest of phase 1

Built here from the apps' copies, to the ground rules above (props take Signals, styles are tokens,
no app types). Each file's doc comment names the copies it came from.

| Component | Candidate | Made from | Differences an app will meet |
|---|---|---|---|
| `Icon`, `registerIcons` | 3 | apparatus `icons.tsx` | Apps register their own paths (`registerIcons({ box: "M…" })`); app-only shapes (`vr`, `box`, `ball`, `hammer`) aren't built in. |
| `ActionBar`, `ActionButton` | 3 | apparatus `ActionBar` / `Btn` | `hidden`, `state` and `icon` are Signals, not functions; an `icon` Signal swaps play / stop without two spans. Positioning is the app's (`floating` is bottom centre). |
| `StatusBar` | 4 | voxel-editor `StatusBar`, apparatus `Stats` | Items are children; `message` takes text or `{ text, error }`. |
| `toast` | 6 | the panels' `toast`, voxel-crawler `showToast` | `toast(text, { kind: "error" })` for the panel's `bad`; several stack. A queue of one at a time (crumbledeep's achievements) stays the app's. |
| `Vec3Group` `fields` | 5 | voxel-editor `SizeFields` | Stacked rows, not one line. |
| `promptBox` | 11 | the panels' `ask(title, { fields })` | Named `promptBox` (`ask` keeps its buttons signature); select options are `{ value, label }`, not tuples; `ok` for `confirm`; numbers come back as numbers. |
| `Menu`, `Select` | 12 | voxel-editor `FileMenu`, apparatus `ExamplesMenu` | Entries are data; inline renaming stays the app's. |
| `Tree` | 10 | voxel-editor `ScenePanel` (`object-mode`), apparatus `Hierarchy` | Data in (`TreeNode`), events out. Reordering within a group (voxel-editor's ▲ ▼) stays the app's buttons; the details form under the tree too. |
| `BottomSheet`, `SheetGrip` | 13 | apparatus `SheetGrip` | `DockHost`'s phone layout stacks docks and has no resizable height, so this is separate. |
| `Stick`, `PadButton`, `touchMode` | 14 | voxel-crawler `Stick` / `Hold` / `touchMode`, crumbledeep `Pad`, deep-dark's joystick | One `Stick` for one-way and floating two-way sticks; `PadButton` covers hold and repeat. Layouts (a d-pad, which buttons where) stay the app's. |
| `Meter` | 15 | voxel-slasher `Bar` | voxel-crawler's `SpeedGauge` (an arc) stays the game's. |
| `FullscreenButton`, `PageConsole` | 16 | (new) | deep-dark's versions are gone, so these were written fresh. |

Tests: `src/test/browser/ui-tests.tsx`. Docs: `docs/smoke-ui/` (toolbars, dialogs, touch).

## Candidates, most duplicated first

Paths are `repo/path:line`, on the repo's default branch unless a branch is named.

### Tier 1: built in three or more repos

1. **Slider with a formatted readout.** ✅ Done: `Slider` has `format`.
   - `crumbledeep/src/ui/hud.tsx:181` (`signal`, `min`, `max`, `step`, `format`)
   - `voxel-crawler/src/ui/hud.tsx:121` (takes a game `Knob` and `help`; extract the generic part)

2. **Segmented choice** (one of N, `Signal<T>`). ✅ Done: `Choices`.
   - `voxel-crawler/src/ui/hud.tsx:638` `Choices<T>({ signal, options: [T, label][] })`
   - `voxel-editor/src/ui/Toolbar.tsx:7` `Choice<T>({ signal, value, label, title })` (one button per call)
   - `homepage/src/main.tsx:71` `Seg<T>({ value, options, label })`
   - `voxel-slasher` branch `claude/calvins-update`, `src/ui/Screens.tsx:64` `MoveToggle`

3. **Button, Icon and an action bar.** ✅ Done: `Button`, `Icon`, `ActionBar`.
   - `apparatus/src/ui/action-bar.tsx:8` `Btn({ label, onClick, children, className, hidden, state })`
     and `ActionBar` (`:20`); the same in `ng` and `particles`
   - `apparatus/src/ui/icons.tsx:22` `Icon({ name })`: SVG paths by name (same in `ng`, `particles`).
     A shared `Icon` needs a way for apps to register their own paths.

4. **Stat / readout and a status bar.** ✅ Done: `Stat`, `StatusBar`. Still open: proc-gen's folding
   performance overlay (above).
   - `crumbledeep/src/ui/hud.tsx:32` `Stat({ label, value, color? })`
   - `apparatus/src/main.tsx:27` `Stats`: a `·`-separated line of values (same in `ng`, `particles`)
   - `voxel-crawler/src/ui/hud.tsx:490` `PerfLine` (fps line)
   - `voxel-editor/src/ui/StatusBar.tsx:5` `StatusBar`

5. **Number fields.** ✅ Done: `NumberField`, `SeedField`, and `Vec3Group` with `fields`.
   - `apparatus/src/ui/controls-dom.tsx:45` `NumberField` (same in `ng`; `particles` has drifted)
   - `apparatus/src/ui/controls-dom.tsx:11` `SeedInput` (a seed field wired to apparatus's store;
     also `ng`, `particles/src/ui/controls-dom.tsx:11`)
   - `voxel-editor/src/ui/SizeFields.tsx:24` `SizeFields`: integer x/y/z fields, commits on change

6. **Toast.** ✅ Done: `toast`.
   - `voxel-crawler/src/ui/hud.tsx:72` `toast` (a `Signal<string>`)
   - `crumbledeep/src/ui/hud.tsx:1297` `AchievementToast` (the generic part is the toast itself)
   - `crumbledeep/panel/web/src/ui.tsx:22` `toast(message, bad?)`, identical in `voxel-crawler/panel`

### Tier 2: built twice, or plainly generic

7. **Toggle switch.** ✅ Done: `Toggle`, kept separate from `Checkbox`.
   `voxel-crawler/src/ui/hud.tsx:629` `OnOff`.
8. **Collapsible section.** ✅ Done: `Section` (a `<details>` inside a `Panel`). `Panel` itself stays as it is
   for now (the owner may extend it later).
9. **Show/hide helper.** smoke-ui has no conditional rendering, so apps bind `display`:
   voxel-editor's `show(signal)`
   (used in `src/ui/FileMenu.tsx`), and inline `computed(() => ... ? '' : 'none')` in apparatus.
   ✅ Done: `visibleWhen`.
10. **Tree / hierarchy list.** ✅ Done: `Tree`. Start from voxel-editor branch `object-mode`,
    `src/ui/ScenePanel.tsx` (drag to reorder and re-parent, rename, hide toggles, indent per level),
    the fullest version. Also `apparatus/src/ui/hierarchy.tsx:19` (same in `ng`). Data in, events out:
    no app types in the component.
11. **Prompt dialog with fields.** ✅ Done: `promptBox`. Extend `ask` to take input fields, after
    `crumbledeep/panel/web/src/ui.tsx:53` `ask(title, { message, fields, confirm, danger })` (fields
    interface at `:44`). Also `crumbledeep/src/ui/hud.tsx:729` `PromptModal`.
12. **Menus.** ✅ Done: `Menu`, `Select`. A dropdown menu with submenus, after `voxel-editor/src/ui/FileMenu.tsx:24`; and a
    styled select, after `apparatus/src/graph/main.tsx:34` `ExamplesMenu`.
13. **Bottom sheet with a drag grip.** ✅ Done: `BottomSheet`, `SheetGrip`. `apparatus/src/ui/dock.tsx` `SheetGrip` (same in `ng`,
    `particles`): touch events, not pointer events, so mobile browsers don't cancel the drag. First
    check whether the phone layout of `DockHost` already covers it; if so, apps switch to that.
14. **Touch controls.** ✅ Done: `Stick`, `PadButton`, `touchMode` (in the components entry point;
    bundlers leave out what an app doesn't import).
    `crumbledeep/src/ui/hud.tsx:84` `Pad` and `:110` `TouchControls`,
    `voxel-crawler/src/ui/touch.tsx:18` `Stick` and `:52` `Hold`.
15. **Meter / progress bar.** ✅ Done: `Meter`. `voxel-slasher/src/ui/Hud.tsx:8` `Bar({ value, className? })`;
    maybe `voxel-crawler/src/ui/hud.tsx:571` `SpeedGauge`.
16. **Fullscreen button and on-page console.** ✅ Done: `FullscreenButton`, `PageConsole`, written
    fresh: deep-dark's `AddFullscreenButton` and `CreateConsoleLogger` are no longer in its repo.

## Phase 2: switching the apps over

Once a release of core has the components, per repo. Each app first moves off the old packages:

- `@n3rdw1z4rd/smoke-ui` → `@n3rdw1z4rd/core` (`Signal`; `computed(fn)` is now `Signal.computed(fn)`)
  and `@n3rdw1z4rd/core/smoke-ui` (`onCleanup`, `unmount`);
- `@n3rdw1z4rd/smoke-ui-components` → `@n3rdw1z4rd/core/smoke-ui/components`;
- `@n3rdw1z4rd/smoke-ui-node-graph` → `@n3rdw1z4rd/core/smoke-ui/node-graph` (and `/worker`; the
  stylesheet is `@n3rdw1z4rd/core/css/node-graph.css`; install CodeMirror for its code panel);
- tsconfig's `jsxImportSource` and the Vite plugin: `@n3rdw1z4rd/core` and
  `@n3rdw1z4rd/core/smoke-ui/vite-plugin`.

Then it replaces its own copies. **Each repo has a `SMOKE_UI.md` at its root, on branch
`smoke-ui-to-core`**, with the exact files, imports and replacements; this table is the summary.

| Repo | smoke-ui now | Replace |
|---|---|---|
| proc-gen | ^0.4.1 | `src/ui`: all of it (done in core) |
| voxel-crawler | ^0.3.3 | `Slider` (generic part), `Choices`, `OnOff`, `PerfLine`, `toast`, touch controls |
| crumbledeep | ^0.3.3 | `Slider`, `Stat`, toast, `PromptModal`, touch controls |
| voxel-editor | ^0.4.1 | `Choice`, `SizeFields`, `StatusBar`, `show`, `ScenePanel` tree, `FileMenu` |
| apparatus | ^0.4.1 | `Btn` / `ActionBar`, `Icon`, `NumberField`, `SeedInput`, `Stats`, `Hierarchy`, `SheetGrip` |
| particles | ^0.2.0 | as apparatus (its `NumberField` is gone); `src/ui/confirm-reset.tsx` → `confirmBox` |
| homepage | ^0.4.1 | `Seg` |
| voxel-slasher | ^0.3.2 | `Bar`, `MoveToggle` (branch `claude/calvins-update`) |
| node-graph-editor | ^0.3.3 | nothing (node-graph only) |
| deep-dark | ^0.2.0 | nothing yet: the fullscreen button and console are gone; `src/touchControls.ts` for touch controls |

Repos on smoke-ui 0.2 or 0.3 are the furthest behind: check what changed up to 0.4.1 before
switching them to core.

## Found along the way, not for the components

- **apparatus and ng share an identical `src/ui/` folder** (`dock`, `action-bar`, `icons`,
  `controls-dom`, `script-editor`, `hierarchy`); particles has an older copy. Whatever doesn't move
  here (`ScriptEditor`, `ScriptBanner`) could become a shared package of its own.
- **crumbledeep and voxel-crawler have the same admin panel.** `panel/web/src/ui.tsx` is identical,
  and most pages under `panel/web/src/pages/` differ by 0 to 4 lines. That's a separate shared package.
- **The helpers `when`, `ago`, `duration`, `kb` and `poll`** in that panel's `ui.tsx` are formatting
  and timing helpers, better placed in core's main entry point than in the components.
- **ai-fun and particles2 carry the same `ollama/index.tsx`** (265 lines).

## Where the code lives

- Most of these repos are private on GitHub under `n3rdw1z4rd`; a session needs access to each.
- **No remote, so only on the owner's machine:** ai-fun, ide, particles2, smoke-test, voxel-space.
- **`ng`** isn't on GitHub under that name (`ngn` is empty; `node-graph-editor` is a different, small
  app). The `ng` mentions above come from a copy on the owner's machine.
- **Newer work on branches:** voxel-editor `object-mode` (the tree view), voxel-slasher
  `claude/calvins-update` (`MoveToggle`).
