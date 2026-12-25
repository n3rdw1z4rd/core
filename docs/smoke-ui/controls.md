# Controls

`@n3rdw1z4rd/core/smoke-ui/components` is a set of themeable controls, each bound to a `Signal`. Changing the signal updates the control, and using the control sets the signal, so there are no change handlers to wire.

<Demo name="controls" height="440px" />

<<< @/examples/controls.tsx

The components ship compiled, so you can use them without JSX by calling them as functions (`Panel({ title, children })`). A default dark theme is applied when the first one renders; see [Theming](/smoke-ui/theming).

## The controls

| Component | Bound to | Notes |
|---|---|---|
| `Panel({ title, children })` | — | a titled container |
| `Row({ label, children })` | — | a label and a control, inside a `Panel` |
| `Slider({ label, signal, min, max, step?, format? })` | `Signal<number>` | `format` says how to show the value, e.g. `(v) => v.toFixed(2)` |
| `NumberField({ label, signal, min?, max?, step?, width? })` | `Signal<number>` | commits on Enter or blur; anything that isn't a number puts the old value back |
| `SeedField({ signal, label? })` | `Signal<number>` | a whole number, with a 🎲 button that picks a random one |
| `Checkbox({ label, signal })` | `Signal<boolean>` | |
| `Toggle({ label, signal })` | `Signal<boolean>` | the same as an on/off switch (`role="switch"`) |
| `Choices({ label?, signal, options })` | `Signal<T>` | one of N, as a segmented control; arrow keys, Home and End move it |
| `Button({ onClick, children, primary?, disabled?, title? })` | — | `primary` fills it with the accent; `disabled` may be a `Signal<boolean>` |
| `Stat({ label, value, color? })` | any value or `Signal` | a read-only readout, like lil-gui's `.listen()` |
| `Section({ title, open?, children })` | — | a group that folds up, like a lil-gui folder |
| `Vec3Group({ title, x, y, z, min, max, step?, fields? })` | three `Signal<number>`s | three sliders, or with `fields` three number fields |
| `Meter({ value, min?, max?, label?, text?, color?, thin?, progress? })` | `Signal<number>` | a bar that fills from the left; `color` may be a `Signal` |
| `visibleWhen(signal, display?)` | `Signal<boolean>` | a `display` value for `style`, to show and hide |
| `KeysPanel({ keymap })` | `Keymap` | an app's keyboard shortcuts, to list and change; see [Input](/guide/input#keyboard-shortcuts) |
| `ControlsPanel({ settings, detected?, orbit?, look?, keys? })` | `Signal<NavigationSettings>` | how a view moves with a mouse or a trackpad, for a Settings window; see [Input](/guide/input#moving-a-view) |

## Meters and vectors

<Demo name="meters" height="300px" />

<<< @/examples/meters.tsx

## Scroll and drag on number fields

`scrubNumbers()` makes number inputs respond to the wheel and to dragging, like a 3D app's fields. Scroll over one once the pointer has rested on it (Shift: 10 steps), or drag inside it left and right; a click without dragging still lets you type.

<Demo name="numbers" height="190px" />

<<< @/examples/numbers.tsx

It keeps to each field's `min`, `max` and `step`, and sends `input` and `change` events as typing does. It skips disabled and read-only fields, fields marked `data-no-scrub`, and touch (a finger drags to scroll the page). Without an argument it covers every number field on the page, now and added later.
