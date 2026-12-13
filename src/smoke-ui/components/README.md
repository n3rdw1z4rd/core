# smoke-ui components (`@n3rdw1z4rd/core/smoke-ui/components`)

A small set of convenience components — `Panel`, `Row`, `Slider`,
`Checkbox`, `Vec3Group`, and dock windows (`DockHost`, `Dock`) — for
smoke-ui, core's JSX runtime, themeable via CSS custom properties.
Formerly `@n3rdw1z4rd/smoke-ui-components`.

## Install

```bash
npm install @n3rdw1z4rd/core
```

To write them as JSX (as below), set up JSX: see "JSX and UI" in
[core's README](../../../README.md).

## Usage

```tsx
import { Signal } from "@n3rdw1z4rd/core";
import { Panel, Vec3Group } from "@n3rdw1z4rd/core/smoke-ui/components";

const posX = new Signal(0);
const posY = new Signal(0);
const posZ = new Signal(0);

const DebugPanel = () => (
  <Panel title="Box Transform">
    <Vec3Group title="Position" x={posX} y={posY} z={posZ} min={-5} max={5} step={0.1} />
  </Panel>
);

document.body.append(<DebugPanel />);
```

A default dark theme is applied automatically when the first component
renders — no setup required to get a reasonable-looking result immediately.
It only fills in values the page hasn't set, so a `setTheme()` call made
before that is kept.

## Theming

Every visual property in these components — colors, spacing, radius, font —
is a named constant from `tokens.ts` whose *value* is a CSS `var()`
reference, not a hardcoded literal. That gets you two things at once:

- **Compile-time safety.** Import `COLOR_ACCENT` instead of writing
  `"var(--smoke-accent)"` by hand, and a typo or rename is a TypeScript
  error instead of a silently broken style.
- **Runtime theming with zero JavaScript re-render.** Since the underlying
  value is still a CSS variable, changing it repaints every component that
  references it immediately — no signal, no subscription, no re-render pass.

### Changing the theme

```ts
import { setTheme } from "@n3rdw1z4rd/core/smoke-ui/components";

setTheme({ accent: "#ff4477", bg: "#111111" });
```

`setTheme` only overrides the keys you pass — anything omitted keeps its
current value. Call it any time; every mounted component using that
variable updates instantly.

### Full theme shape

```ts
import { defaultTheme, setTheme } from "@n3rdw1z4rd/core/smoke-ui/components";

setTheme({
  ...defaultTheme,
  bg: "#ffffff",
  fg: "#111111",
  // ...override the rest as needed
});
```

### Scoped themes

`setTheme` accepts an optional second argument — the element to apply
variables to (defaults to `document.documentElement`, i.e. global). Pass a
specific container element to theme just one panel differently from the
rest of the page:

```ts
setTheme({ accent: "#22cc88" }, someContainerElement);
```

### Available tokens

| Category | Tokens |
|---|---|
| Color | `bg`, `bgElevated`, `fg`, `fgMuted`, `accent`, `border`, `danger`, `success`, `warn` |
| Spacing | `spacingXs`, `spacingSm`, `spacingMd`, `spacingLg` |
| Radius | `radiusSm`, `radiusMd` |
| Typography | `fontMono`, `fontSizeSm`, `fontSizeMd` |

## Components

- **`Panel({ title, children })`** — a titled container.
- **`Row({ label, children })`** — a label + control row, used inside `Panel`.
- **`Slider({ label, signal, min, max, step?, format? })`** — a range input
  bound to a `Signal<number>`, with a readout: `format` says how to show the
  value (`(v) => v.toFixed(2)`; default `String`). The range stretches to fill
  its row.
- **`Checkbox({ label, signal })`** — a checkbox bound to a `Signal<boolean>`.
- **`Toggle({ label, signal })`** — the same as an on/off switch
  (`role="switch"`).
- **`Choices({ label?, signal, options })`** — a segmented control, one of N:
  `options` is `{ value, label, title? }[]`. A `radiogroup`: arrow keys, Home
  and End move the choice. Without `label` it's the buttons alone.
- **`NumberField({ label, signal, min?, max?, step?, width? })`** — a number
  input that commits on Enter or blur, kept within `min` and `max`; anything
  that isn't a number puts the old value back. Works with `scrubNumbers()`.
- **`SeedField({ signal, label? })`** — a whole-number seed field with a 🎲
  button that picks a random seed.
- **`Button({ onClick, children, title?, primary?, disabled? })`** —
  `primary` fills it with the accent color; `disabled` is a
  `Signal<boolean>`.
- **`Stat({ label, value, color? })`** — a read-only label and value (a
  `Signal` or a plain string or number), like lil-gui's `.listen()`.
- **`Section({ title, open?, children })`** — a titled group that folds up
  (a `<details>`), for inside a `Panel`, like a lil-gui folder.
- **`Vec3Group({ title, x, y, z, min, max, step?, fields? })`** — three
  `Slider`s for x/y/z, e.g. for position/rotation/scale; with `fields`, three
  `NumberField`s instead (then `min` and `max` are optional).
- **`Meter({ value, min?, max?, label?, text?, color?, thin?, progress? })`** —
  a bar that fills from the left (health, progress), clamped to `min`..`max`
  (default 0..1). `text` is a readout beside the label; `color` may be a
  `Signal`, to turn red when low.
- **`visibleWhen(condition, display = "block")`** — smoke-ui has no
  conditional rendering, so show and hide by binding `display`:
  `style={{ display: visibleWhen(advanced) }}`.

`npm run demo:components` then `/controls.html` has them all in one panel.

## Docks

Free-floating windows over the app's main view, moved and resized by
dragging, their edges snapping to the screen's and each other's, the layout
kept in the browser.

```tsx
import { Dock, DockHost, DockLayout, HOST } from "@n3rdw1z4rd/core/smoke-ui/components";

const layout = new DockLayout("my-app.layout", [
  { id: "palette", width: 220, left: HOST, top: HOST },
  { id: "scene", width: 260, right: HOST, top: HOST },
  { id: "model", width: 260, right: HOST, below: "scene" },
]);

document.body.append(
  <DockHost layout={layout} center={viewportElement}>
    <Dock id="palette" title="Palette">…</Dock>
    <Dock id="scene" title="Scene">…</Dock>
    <Dock id="model" title="Model">…</Dock>
  </DockHost>,
);
```

Give the host a size (e.g. `flex: 1` in a column, or a fixed height):
`center` fills it, and the windows float over it.

- **Where a window starts**: a `width`, and on each axis either a place
  (`x`, `y`) or a snap: its `left`, `right`, `top` or `bottom` on the same
  edge of the host (`HOST`) or of another window, or `rightOf`, `leftOf`,
  `below`, `above` another window. `height` is the most it may be; by
  default, as tall as its content.
- **Moving.** Drag a window by its title, or by any part of it that isn't a
  control (a button, input, link, label, canvas, or anything marked
  `data-dock-nodrag`). It moves freely; an edge that comes within
  `SNAP_DISTANCE` (10px) of the screen's edge or another window's snaps to
  it, with a line showing where. Escape puts it back.
- **Snapped windows follow** what they're snapped to: as it moves, resizes,
  rolls up, or as the screen resizes (a window on the right edge stays on the
  right). Moving a window takes along the windows held only by it; ones also
  held by the screen or by another window stay, let go of it.
- **Resizing** from any edge or corner. A dragged edge snaps too; a window
  snapped beside the edge dragged gives way (its far edge stays), and the ones
  under it follow. No window is taller than its content: it scrolls when it's
  given less.
- **Rolling up**: the button in the title rolls a window up to its title bar
  (the title always shows); the windows under it move up.
- **Looks**: slightly see-through, with the last window touched brought to
  the front and outlined, and the one moving highlighted.
- **Kept** in `localStorage` under the key given (`null`: not kept);
  `layout.reset()` goes back to the defaults. A kept layout that no longer
  fits the app's windows gives way to the defaults.
- **Phones.** Narrower than `stackBelow` px (700 by default), the windows
  stack under the center (`--smoke-docks-center-height` tall, 55vh by
  default), and a tap on a title rolls one up.

The layout logic is plain functions (`resolve`, `moveWindow`,
`resizeWindow`, `groupOf`) on plain data (`DockState[]`), tested without a
browser (`npm test`). `npm run demo:components` serves a page to try them on.

## Sheets, tabs and dialogs

```tsx
import { Signal } from "@n3rdw1z4rd/core";
import { Sheet, Tabs, confirmBox } from "@n3rdw1z4rd/core/smoke-ui/components";

const settingsOpen = new Signal(false);
document.body.append(
  <Sheet title="Settings" open={settingsOpen}>
    <Tabs pages={[
      { id: "view", label: "View", content: <div>…</div> },
      { id: "interface", label: "Interface", content: <div>…</div> },
    ]} />
  </Sheet>,
);
settingsOpen.set(true);

if (await confirmBox("Empty the trash?", "3 documents go for good.", "Empty", "Cancel", true)) { … }
```

- **`Sheet({ title, open, width? })`**: a titled window over the page, the
  rest shaded and out of reach (a modal `<dialog>`), open while `open` is
  true; the ×, Escape or a click on the shade closes it.
- **`Tabs({ pages, selected? })`**: a strip of tabs over pages, one showing:
  the one `selected` (a `Signal<string>`) names. Arrow keys, Home and End move
  along the strip.
- **`ask(title, text, buttons)`**, **`confirmBox(title, text, ok?, cancel?, danger?)`**,
  **`alertBox(title, text, ok?)`**: small dialogs in place of the browser's
  `confirm()` and `alert()`, resolving to the button pressed (Escape: the
  last, i.e. Cancel). One at a time; a second waits for the first.

- **`promptBox(title, { message?, fields?, ok?, cancel?, danger? })`**: asks
  for values in place of `prompt()`. `fields` are `{ name, label, type?, value?,
  options?, placeholder?, required?, min?, max?, step? }` (types: `text`,
  `password`, `number`, `checkbox`, `select`). Resolves to the values by name
  (numbers as numbers, checkboxes as booleans), or `null` on Cancel.
- **`toast(message, { kind?, ms?, onClick? })`**: a short message at the bottom
  of the page that goes by itself (`kind`: `info`, `success`, `error`; `ms: 0`
  stays until clicked). Returns a function that dismisses it.

`npm run demo:components` then `/sheets.html` shows them.

## Toolbars, menus, trees and status

```tsx
import { Signal } from "@n3rdw1z4rd/core";
import { ActionBar, ActionButton, Menu, StatusBar, Tree, registerIcons } from "@n3rdw1z4rd/core/smoke-ui/components";

registerIcons({ box: "M4 7h16v10H4z" });            // your own icons, by name
const playing = new Signal(false);

<ActionBar label="tools" floating>
  <ActionButton label="play / stop (space)" active={playing}
    icon={Signal.computed(() => (playing.get() ? "stop" : "play"))} onClick={togglePlay} />
  <ActionButton label="add a box (b)" icon="box" onClick={addBox} />
</ActionBar>

<Menu label={docName} align="end" items={() => [
  { label: "New…", shortcut: "Alt+N", onSelect: newDocument },
  { label: "Recent", items: () => recent().map((r) => ({ label: r.name, onSelect: () => open(r) })) },
  "separator",
  { label: "Settings…", onSelect: () => settingsOpen.set(true) },
]} />

<Tree label="Scene" nodes={sceneNodes} selected={selectedId}
  onRename={rename} onToggleHidden={toggleHidden} onMove={reparent} />

<StatusBar message={status} hint="Wheel zoom · F frame">{fps}{voxelCount}</StatusBar>
```

- **`Icon({ name, size?, title? })`**: an inline SVG icon by name, in
  `currentColor`. `registerIcons({ name: pathData })` adds or replaces icons
  (24×24 path data; `{ d, filled: true }` for solid ones); `iconNames()` lists
  them. Built in: `play`, `pause`, `step`, `stop`, `restart`, `code`, `panel`,
  `eye`, `eyeOff`, `close`, `plus`, `minus`, `check`, `trash`, `fit`, `menu`,
  `chevronDown`, `chevronRight`, `fullscreen`, `fullscreenExit`.
- **`ActionBar({ label, floating?, children })`** and
  **`ActionButton({ label, onClick, icon?, hidden?, disabled?, active?, state? })`**:
  a pill of round, thumb-sized buttons (36px, 44px on touch screens). `icon`
  may be a `Signal`; `active` sets `aria-pressed`; `state` is copied to
  `data-state` for the app's own CSS. Arrow keys move along the bar.
- **`Menu({ label, items, title?, align? })`**: a button that drops down a menu
  of `{ label, onSelect?, shortcut?, title?, disabled?, items? }` entries,
  `"separator"` and `{ note }`, with submenus (`items`, or a function called
  each time it opens). Arrow keys, Enter and Escape work; `align: "end"` opens
  it, and its submenus, toward the left.
- **`Select({ options, signal?, placeholder?, onPick? })`**: a dropdown list in
  the theme's look. Bound to `signal`, or a menu of actions with `onPick` that
  shows `placeholder` again after each pick.
- **`Tree({ label, nodes, selected, filter?, maxRows?, onActivate?, onRename?, onToggleHidden?, onMove? })`**:
  rows that fold, from data: `nodes` is a `Signal<TreeNode[]>` (`{ id, label,
  info?, children?, hidden? }`), `selected` a `Signal<string | null>`. Arrow
  keys move and fold, Enter or a double click activates, F2 renames. Each
  `on…` callback turns on its feature: the eye button, renaming, dragging a
  row onto one with `children` (or onto the list's end, to the top).
- **`StatusBar({ message?, hint?, inline?, children })`**: a `·`-separated line
  of readouts. An item given as text or a `Signal` hides while it's empty.
  `message` is a `Signal` of text or `{ text, error }`; `hint` is muted, at
  the far end.

## Touch and phones

- **`BottomSheet({ label, fraction, open?, min?, max?, children })`**: a panel
  along the bottom of its (positioned) container, `fraction` of its height,
  with a grip to drag it taller or shorter. **`SheetGrip({ fraction, … })`**
  is the grip alone, for a panel of your own. Touch drags use touch events,
  so mobile browsers don't cancel them.
- **`Stick({ onChange, axis?, radius?, deadZone?, floating?, label? })`**: an
  analog stick: `onChange(x, y)` from -1 to 1, back to 0 on release. `axis:
  "x"` or `"y"` makes a one-way stick (steering, throttle); `floating` puts it
  where the finger lands.
- **`PadButton({ label, onPress?, onHold?, repeat? })`**: a button that acts on
  press, not release; `repeat` keeps `onPress` firing while held, like a key.
- **`touchMode()`**: a page-wide `Signal<boolean>`, on with a touch and off
  with a key press, for showing touch controls: `visibleWhen(touchMode())`.
- **`FullscreenButton({ target?, label? })`**: an `ActionButton` that toggles
  fullscreen, hidden where the browser can't.
- **`PageConsole({ open?, max? })`**: an on-page copy of the console (and
  uncaught errors), for phones without dev tools; unmounting it puts the
  console back.

`npm run demo:components` then `/ui.html` shows these and the section above.

## Number fields: scroll and drag

```ts
import { scrubNumbers } from "@n3rdw1z4rd/core/smoke-ui/components";

scrubNumbers(); // every <input type="number"> on the page, now and added later
```

- **Scroll** over a field: up adds a step, down takes one (Shift: 10). Only
  once the pointer has rested on it a moment (`restMs`, 250), so scrolling a
  panel past fields doesn't change them.
- **Drag inside** a field, left or right: the value follows
  (`pixelsPerStep`, 4 px a step; Shift: 10). A click without dragging still
  puts the caret in to type.
- Keeps to each field's `min`, `max` and `step`; sends `input` events as the
  value changes and `change` after each turn of the wheel and at the end of a
  drag, as typing does. Skips disabled and read-only fields, fields marked
  `data-no-scrub`, and touch (a finger drags to scroll the page).
- `scrubNumbers(panel)` limits it to one element; it returns a function that
  stops it. `stepValue` is the arithmetic (steps, limits, no floating-point
  dust), tested on its own.

`npm run demo:components` then `/numbers.html` has a few to try.

## More to come

[CONSOLIDATION.md](CONSOLIDATION.md) lists the components the apps built for themselves that
belong here, and what's left to move.
