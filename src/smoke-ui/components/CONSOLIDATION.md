# Consolidating app components into smoke-ui components

A brief for moving the UI components that n3rdw1z4rd's apps each built for themselves into
`@n3rdw1z4rd/core/smoke-ui/components`, then switching those apps over to the shared versions.

Written 2026-12-13 for `@n3rdw1z4rd/smoke-ui-components`, from a scan of every local checkout that
depends on `@n3rdw1z4rd/smoke-ui`, after fetching each remote. Each component below was matched by
name, props and a quick look at its body, not a full read: confirm each one is generic before
moving it.

Updated the same day, when smoke-ui, smoke-ui-components and smoke-ui-node-graph moved into
`@n3rdw1z4rd/core`: the old packages are being retired, so this work now happens here. The nine
components proc-gen had already consolidated are in (see "Done" below).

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
  needs a DOM in `src/test/browser/` (headless Chromium: `npm run test:browser:headless`). Add a
  page or section under `demo/components/` (`npm run demo:components`) and an entry in this
  folder's `README.md`. Bump core's minor version; publishing is the owner's call.
- **Leave game-specific UI where it is** (Minimap, Hotbar, Garage, PackScreen, the crumbledeep
  modals, HUDs).

## What the components have today

`Panel`, `Row`, `Slider` (with `format`), `Checkbox`, `Toggle`, `Choices`, `NumberField`,
`SeedField`, `Button`, `Stat`, `Section`, `Vec3Group`, `Tabs`, `Sheet`, `ask` / `confirmBox` /
`alertBox` (buttons only), `DockHost` / `Dock` / `DockLayout`, `scrubNumbers` / `stepValue`
(scroll and drag on number fields), `visibleWhen`, `setTheme` / `ensureTheme` and the tokens.
See this folder's `README.md`.

## Done: moved in from proc-gen `src/ui`

[`n3rdw1z4rd/proc-gen`](https://github.com/n3rdw1z4rd/proc-gen), branch `dev`, folder `src/ui`
(commit `b13c62d`), had merged the best version of nine candidates across the apps. They moved in
nearly as they were; each file's doc comment still names the app versions it came from.

| Component | Candidate | Made from | Changed on the way in |
|---|---|---|---|
| `Slider` | 1 | protolife (`format`) | Replaces the old `Slider`, same props plus `format`; the range stretches to fill its row. |
| `Choices` | 2 | voxel-slasher `MoveToggle`, homepage `Seg` | `T` is taken from `signal` only (`NoInfer`), so a `Signal<'a' \| 'b'>` with literal options type-checks. |
| `Button` | 3 | protolife | Its `disabled` binding is released on `unmount`. |
| `Stat` | 4 | protolife, with crumbledeep's `color` | Generic, so a `Signal` of a string union is accepted. |
| `NumberField` | 5 | apparatus (also ng) | |
| `SeedField` | 5 | apparatus `SeedInput` | |
| `Toggle` | 7 | protolife `Toggle`, voxel-crawler `OnOff` | |
| `Section` | 8 | protolife, made collapsible | |
| `visibleWhen` | 9 | protolife | |

Each has browser tests (`src/test/browser/controls-tests.tsx`), and `demo/components/controls.html`
has them all in one panel. proc-gen should now delete its `src/ui` and import these (phase 2).

Also in proc-gen, for candidate 4: `src/common/scene.tsx` has `createPerfOverlay`, a corner readout
that folds to one line (fps, frame time, draw calls, triangles) and unfolds to a table, remembering
which in `localStorage`. Its numbers are three.js-specific, but the folding readout itself is
generic, and could become a component here.

**Still to do:** `Icon` and the action bar (3), a status bar (4), toast (6), and everything in tier 2
from 10 on.

## Candidates, most duplicated first

Paths are `repo/path:line`, on the repo's default branch unless a branch is named.

### Tier 1: built in three or more repos

1. **Slider with a formatted readout.** ✅ Done: `Slider` has `format`.
   - `protolife/src/ui/controls.tsx:15` (`value`, `format`; see the appendix)
   - `crumbledeep/src/ui/hud.tsx:181` (`signal`, `min`, `max`, `step`, `format`)
   - `voxel-crawler/src/ui/hud.tsx:121` (takes a game `Knob` and `help`; extract the generic part)

2. **Segmented choice** (one of N, `Signal<T>`). ✅ Done: `Choices`.
   - `voxel-crawler/src/ui/hud.tsx:638` `Choices<T>({ signal, options: [T, label][] })`
   - `voxel-editor/src/ui/Toolbar.tsx:7` `Choice<T>({ signal, value, label, title })` (one button per call)
   - `homepage/src/main.tsx:71` `Seg<T>({ value, options, label })`
   - `voxel-slasher` branch `claude/calvins-update`, `src/ui/Screens.tsx:64` `MoveToggle`

3. **Button, Icon and an action bar.** `Button` ✅ done; **`Icon` and the action bar are still to do.**
   - `protolife/src/ui/controls.tsx:53` `Button({ onClick, children, title?, primary? })`
   - `apparatus/src/ui/action-bar.tsx:8` `Btn({ label, onClick, children, className, hidden, state })`
     and `ActionBar` (`:20`); the same in `ng` and `particles`
   - `apparatus/src/ui/icons.tsx:22` `Icon({ name })`: SVG paths by name (same in `ng`, `particles`).
     A shared `Icon` needs a way for apps to register their own paths.

4. **Stat / readout and a status bar.** `Stat` ✅ done; **the status bar is still to do** (see also
   proc-gen's folding performance overlay, above).
   - `protolife/src/ui/controls.tsx:60` `Stat({ label, value: Signal<string> })`
   - `crumbledeep/src/ui/hud.tsx:32` `Stat({ label, value, color? })`
   - `apparatus/src/main.tsx:27` `Stats`: a `·`-separated line of values (same in `ng`, `particles`)
   - `voxel-crawler/src/ui/hud.tsx:490` `PerfLine` (fps line)
   - `voxel-editor/src/ui/StatusBar.tsx:5` `StatusBar`

5. **Number fields.** `NumberField` and `SeedField` ✅ done. Still open: `Vec3Group` could offer
   fields as well as sliders, and voxel-editor's `SizeFields` (below) is a `Vec3Group` of fields.
   - `apparatus/src/ui/controls-dom.tsx:45` `NumberField` (same in `ng`; `particles` has drifted)
   - `apparatus/src/ui/controls-dom.tsx:11` `SeedInput` (a seed field wired to apparatus's store;
     also `ng`, `particles/src/ui/controls-dom.tsx:11`)
   - `voxel-editor/src/ui/SizeFields.tsx:24` `SizeFields`: integer x/y/z fields, commits on change

6. **Toast.**
   - `voxel-crawler/src/ui/hud.tsx:72` `toast` (a `Signal<string>`)
   - `crumbledeep/src/ui/hud.tsx:1297` `AchievementToast` (the generic part is the toast itself)
   - `crumbledeep/panel/web/src/ui.tsx:22` `toast(message, bad?)`, identical in `voxel-crawler/panel`

### Tier 2: built twice, or plainly generic

7. **Toggle switch.** ✅ Done: `Toggle`, kept separate from `Checkbox`.
   `protolife/src/ui/controls.tsx:42`, `voxel-crawler/src/ui/hud.tsx:629` `OnOff`.
8. **Collapsible section.** ✅ Done: `Section` (a `<details>` inside a `Panel`). Still open: whether
   `Panel` itself should collapse too (`collapsible` / `open: Signal<boolean>`).
   `protolife/src/ui/controls.tsx:8` `Section`.
9. **Show/hide helper.** smoke-ui has no conditional rendering, so apps bind `display`:
   `protolife/src/ui/controls.tsx` `visibleWhen(cond, display)`, voxel-editor's `show(signal)`
   (used in `src/ui/FileMenu.tsx`), and inline `computed(() => ... ? '' : 'none')` in apparatus.
   ✅ Done: `visibleWhen`.
10. **Tree / hierarchy list.** Start from voxel-editor branch `object-mode`,
    `src/ui/ScenePanel.tsx` (drag to reorder and re-parent, rename, hide toggles, indent per level),
    the fullest version. Also `apparatus/src/ui/hierarchy.tsx:19` (same in `ng`). Data in, events out:
    no app types in the component.
11. **Prompt dialog with fields.** Extend `ask` to take input fields, after
    `crumbledeep/panel/web/src/ui.tsx:53` `ask(title, { message, fields, confirm, danger })` (fields
    interface at `:44`). Also `crumbledeep/src/ui/hud.tsx:729` `PromptModal`.
12. **Menus.** A dropdown menu with submenus, after `voxel-editor/src/ui/FileMenu.tsx:24`; and a
    styled select, after `apparatus/src/graph/main.tsx:34` `ExamplesMenu`.
13. **Bottom sheet with a drag grip.** `apparatus/src/ui/dock.tsx` `SheetGrip` (same in `ng`,
    `particles`): touch events, not pointer events, so mobile browsers don't cancel the drag. First
    check whether the phone layout of `DockHost` already covers it; if so, apps switch to that.
14. **Touch controls** (maybe their own entry point, e.g. `smoke-ui-components/touch`):
    `crumbledeep/src/ui/hud.tsx:84` `Pad` and `:110` `TouchControls`,
    `voxel-crawler/src/ui/touch.tsx:18` `Stick` and `:52` `Hold`.
15. **Meter / progress bar.** `voxel-slasher/src/ui/Hud.tsx:8` `Bar({ value, className? })`;
    maybe `voxel-crawler/src/ui/hud.tsx:571` `SpeedGauge`.
16. **Fullscreen button and on-page console.** `deep-dark/src/helpers.tsx:1` `AddFullscreenButton`,
    `deep-dark/src/console.tsx:64` `CreateConsoleLogger`.

## Phase 2: switching the apps over

Once a release of core has the components, per repo. Each app first moves off the old packages:

- `@n3rdw1z4rd/smoke-ui` → `@n3rdw1z4rd/core` (`Signal`; `computed(fn)` is now `Signal.computed(fn)`)
  and `@n3rdw1z4rd/core/smoke-ui` (`onCleanup`, `unmount`);
- `@n3rdw1z4rd/smoke-ui-components` → `@n3rdw1z4rd/core/smoke-ui/components`;
- `@n3rdw1z4rd/smoke-ui-node-graph` → `@n3rdw1z4rd/core/smoke-ui/node-graph` (and `/worker`; the
  stylesheet is `@n3rdw1z4rd/core/css/node-graph.css`; install CodeMirror for its code panel);
- tsconfig's `jsxImportSource` and the Vite plugin: `@n3rdw1z4rd/core` and
  `@n3rdw1z4rd/core/smoke-ui/vite-plugin`.

Then it replaces its own copies:

| Repo | smoke-ui now | Replace |
|---|---|---|
| proc-gen | ^0.4.1 | `src/ui`: all of it (done in core) |
| protolife (no remote) | ^0.2.0 | `src/ui/controls.tsx`: all of it |
| voxel-crawler | ^0.3.3 | `Slider` (generic part), `Choices`, `OnOff`, `PerfLine`, `toast`, touch controls |
| crumbledeep | ^0.3.3 | `Slider`, `Stat`, toast, `PromptModal`, touch controls |
| voxel-editor | ^0.4.1 | `Choice`, `SizeFields`, `StatusBar`, `show`, `ScenePanel` tree, `FileMenu` |
| apparatus, ng | ^0.4.1 / ^0.2.0 | `Btn` / `ActionBar`, `Icon`, `NumberField`, `SeedInput`, `Stats`, `Hierarchy`, `SheetGrip` |
| particles | ^0.2.0 | as apparatus; `src/ui/confirm-reset.tsx` → `confirmBox` |
| homepage | ^0.4.1 | `Seg` |
| voxel-slasher | ^0.3.2 | `Bar`, `MoveToggle` (branch `claude/calvins-update`) |
| deep-dark | ^0.2.0 | fullscreen button, console |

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
- **No remote, so only on the owner's machine:** ai-fun, ide, particles2, protolife, smoke-test,
  voxel-space. protolife's controls are copied in the appendix so this work doesn't depend on it.
- **Newer work on branches:** voxel-editor `object-mode` (the tree view), voxel-slasher
  `claude/calvins-update` (`MoveToggle`).

## Appendix: `protolife/src/ui/controls.tsx`

The cleanest small set of Signal-bound controls among the apps, and not on GitHub:

```tsx
import { Signal } from "@n3rdw1z4rd/smoke-ui";

/**
 * Small lil-gui-style controls bound directly to Signals.
 * smoke-ui has no conditional rendering, so visibility is a bound style.
 */

export const Section = (props: { title: string; children?: unknown }) => (
    <section className="section">
        <h2>{props.title}</h2>
        {props.children}
    </section>
);

export const Slider = (props: {
    label: string;
    value: Signal<number>;
    min: number;
    max: number;
    step?: number;
    format?: (v: number) => string;
}) => {
    const fmt = props.format ?? ((v: number) => String(v));
    const shown = new Signal(fmt(props.value.get()));
    props.value.subscribe((v) => shown.set(fmt(v)));
    return (
        <label className="row slider">
            <span className="label">{props.label}</span>
            <input
                type="range"
                min={String(props.min)}
                max={String(props.max)}
                step={String(props.step ?? 1)}
                value={props.value}
                onInput={(e: Event) => props.value.set(Number((e.target as HTMLInputElement).value))}
            />
            <span className="value">{shown}</span>
        </label>
    );
};

export const Toggle = (props: { label: string; value: Signal<boolean> }) => (
    <label className="row toggle">
        <input
            type="checkbox"
            checked={props.value}
            onChange={(e: Event) => props.value.set((e.target as HTMLInputElement).checked)}
        />
        <span className="label">{props.label}</span>
    </label>
);

export const Button = (props: { onClick: () => void; children?: unknown; title?: string; primary?: boolean }) => (
    <button className={props.primary ? "btn primary" : "btn"} title={props.title ?? ""} onClick={props.onClick}>
        {props.children}
    </button>
);

/** a label/value pair for the readout grid */
export const Stat = (props: { label: string; value: Signal<string> }) => (
    <div className="stat">
        <span className="stat-label">{props.label}</span>
        <span className="stat-value">{props.value}</span>
    </div>
);

export function visibleWhen(cond: Signal<boolean>, display = "block"): Signal<string> {
    const out = new Signal(cond.get() ? display : "none");
    cond.subscribe((v) => out.set(v ? display : "none"));
    return out;
}
```
