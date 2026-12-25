# Input

Two layers:
- **`Input`** turns DOM events into named events.
- **`InputManager`** binds keys, buttons, mouse movement, scrolling, pinches, touch, gamepads and VR controllers to named actions, in **contexts**.

Games read actions once per frame. Apps take callbacks as input happens. Both use the same bindings, and those can be saved as JSON.

`InputActionMap` is the older name for an `InputManager`, and existing code keeps working. See [Porting](#porting) for what changed.

## Input

`Input` is event-based and needs no frame loop.

```ts
import { Input } from "@n3rdw1z4rd/core";

const input = Input.instance;   // shared; or new Input(element) for one of your own
input.target = canvas;          // pointer positions are measured on it (keys are always read from window)

input.on("keyw_down", "arrowup_down", () => move(0, -1));
input.on("button0_clicked", () => select(input.pointerPosition));   // not after a drag
input.on("mouse_wheel", (ev: WheelEvent) => zoom(ev.deltaY));
```

## Actions

```ts
import { InputManager, gesture, key, pad, padAxis, xr } from "@n3rdw1z4rd/core";

const controls = new InputManager();   // reads Input.instance; has ui_accept, ui_cancel, ui_left, … built in

controls.actions.add("jump", [key("Space"), pad("A"), gesture("tap"), xr("right", "primary")]);
controls.actions.add("move_left", [key("KeyA"), padAxis("leftX", -1)]);
// … move_right, move_forward, move_back

// once per frame, before game logic
controls.update();

if (controls.isActionJustPressed("jump")) player.jump();
const move = controls.getVector("move_left", "move_right", "move_forward", "move_back");
```

- **Devices:** keyboard, mouse and pen, touch, gamepads (each its own device, for local multiplayer) and WebXR controllers (`controls.attachXR(session)`) all feed the same actions.
- **Repeat:** `{ repeat: true }` keeps a held action pressing again, like a held key in a text field. The `ui_*` directions repeat by default.
- **Rebinding:** `actions.toJSON()` and `load()` save and restore bindings. `captureBinding()` waits for the next input; with `{ modifiers: true }` it records held modifiers too (Ctrl+S).
- **Labels:** `bindingLabel(binding)` names a binding ("Ctrl+S", or "⌘S" on a Mac). After `loadKeyboardLayout()` it uses the keys printed on the player's keyboard.

### Modifiers

```ts
key("KeyZ", { mod: true })              // Command on a Mac, Ctrl elsewhere
key("KeyZ", { mod: true, shift: true })
mouse("left", { shift: true })           // mouse, wheel, motion and scroll bindings take modifiers too
key("KeyQ", { shift: false })            // false: must not be held
```

- **`true`:** the modifier must be held.
- **`false`:** it must not be held.
- **Left out:** it isn't checked, so Shift + W still walks.

Within a context, the most specific binding on an input wins. Ctrl+Z hides a plain Z, and Ctrl+Shift+Z hides Ctrl+Z. Callbacks don't need to check modifiers themselves.

For an app's keys, where each combination does one thing, `shortcut(code, { mod?, shift?, alt? })` needs exactly those modifiers: `shortcut("KeyZ")` is Z alone, not Alt+Z or Ctrl+Z.

The modifiers come from the key event's own flags (`shiftKey`, `ctrlKey`…), so a modifier let go in another window doesn't stick. On a Mac, keys pressed while Command is held go up with it, since the browser sends them no keyup.

A bound key is kept from the browser (`preventDefault`) only when a context that gets it binds it with the modifiers held: an R binding leaves Ctrl+R (reload) to the browser.

### Movement

These bindings give movement rather than a press:

| Binding | Gives |
|---|---|
| `motion()` | mouse or pen movement, in pixels |
| `motion("middle", mods?)` | a drag with that button |
| `scroll(device?, mods?)` | scrolling in pixels, from `"mouse"`, `"trackpad"`, or either |
| `pinch()` | a scale factor (above 1: fingers apart), from a trackpad or two fingers |
| `touchDrag(1 \| 2)` | fingers dragging on a touch screen |

Read them with `getActionDelta(action)` and `getActionScale(action)`, or with the `moved` phase:

```ts
view.actions
    .add("orbit", [motion("middle"), scroll("trackpad")])
    .add("pan", [motion("middle", { shift: true }), scroll("trackpad", { shift: true })])
    .add("zoom", [scroll("mouse", undefined, -1), pinch()]);

view.onAction("orbit", "moved", (e) => camera.orbit(e.delta.x, e.delta.y));
view.onAction("zoom", "moved", (e) => camera.zoomAt(e.x, e.y, e.scale * Math.exp(-e.delta.y * 0.0015)));
```

- **Mouse or trackpad:** browsers don't say which one scrolled. `wheelMode` is `"auto"` by default, which tells them apart from the events themselves (`classifyWheel`). For a setting, set it to `"mouse"` or `"trackpad"`. `scrollDevice` and `onScrollDeviceChange` say what the last scroll came from.
- **Pinch:** a trackpad pinch (Ctrl + wheel in Chrome and Firefox, gesture events in Safari) is always a pinch, never scrolling. A Ctrl + mouse wheel notch is still scrolling.
- **Drags:** a drag keeps the modifiers it started with, and stays with the context it started in.

### Contexts

Every manager has a main context, and the manager's own methods use it. Add more for parts of a game or app:

```ts
const game = controls.addContext("game");
const pause = controls.addContext("pause", { exclusive: true, stacked: true });

pause.push();   // the pause menu opens: nothing reaches the game, and its held actions release
pause.pop();
```

Contexts get input in this order:
1. **The stack:** contexts put there with `push()`, the last one pushed first.
2. **Areas:** contexts with an `element` that the pointer is over, or that holds the focus.
3. **The rest:** contexts for the whole page.

Within each group, higher `priority` goes first, then the order they were added.

| Option | Effect |
|---|---|
| `exclusive` | the contexts below it get nothing |
| `stacked` | only gets input while on the stack |
| `element` | an area: a view or panel |
| `enabled: false` | gets nothing |
| `when: () => boolean` | gets nothing while it returns false: for state kept elsewhere (a mode, "no dialog is open") |

A press belongs to the first context in the order that binds it. The ones below don't see it, even after the context above goes away, until the key is let go.

An area keeps a drag that started in it until the buttons are let go. A key goes to the area under the pointer, as in Blender.

`onKey(callback)` gets every key pressed while the context is active, before its actions. That's for typed input, like numbers typed into a running tool. Return `true` to keep the key from the contexts below.

### Without a frame loop

Apps and editors can pass `updateOnInput: true`. `update()` then runs after every input event, so `onAction` callbacks fire as input happens:

```ts
const shortcuts = new InputManager({ updateOnInput: true, defaults: false });
shortcuts.actions.add("undo", [key("KeyZ", { mod: true })]);
shortcuts.actions.add("redo", [key("KeyZ", { mod: true, shift: true }), key("KeyY", { ctrl: true })]);
shortcuts.onAction("undo", "pressed", undo);
shortcuts.onAction("redo", "pressed", redo);
```

## Moving a view

`ViewNavigation` orbits, pans and zooms a view with a mouse, a trackpad and touch, by `NavigationSettings`. It has its own `InputManager` on the view's element, and leaves clicks to the view.

```ts
import { ViewNavigation, navigationSettings } from "@n3rdw1z4rd/core";
import { ControlsPanel } from "@n3rdw1z4rd/core/smoke-ui/components";

const settings = new Signal(navigationSettings(JSON.parse(localStorage.getItem("controls") ?? "null")));
settings.subscribe((s) => localStorage.setItem("controls", JSON.stringify(s)));

const nav = new ViewNavigation(canvas, {
    orbit: (dx, dy) => camera.rotate(dx, dy),   // leave it out for a 2D view: orbiting pans
    pan: (dx, dy) => camera.pan(dx, dy),
    zoom: (factor, x, y) => camera.zoomAt(x, y, factor),
    look: (dx, dy) => camera.look(dx, dy),      // optional: hold the right button
}, { settings, paused: () => toolRunning });

// in a Settings window
<ControlsPanel settings={settings} detected={nav.scrollDevice} look="WASD to fly" keys={[["Tab", "Edit mode"]]} />
```

- **The settings:** `device` (`"auto"`, `"mouse"` or `"trackpad"`), `orbitButton` (`"middle"` or `"right"`), the speeds and the inverts. `navigationSettings(saved)` reads stored ones back, with defaults for anything missing.
- **The bindings:** `navigationBindings(settings)` gives each move's bindings. `ViewNavigation` binds those, and the panel lists them.
- **The panel's list** only shows what works with the device chosen, so it never lists every way at once.

## Keyboard shortcuts

`Keymap` keeps an app's shortcuts as commands on the manager's contexts. Each has a name to show, a group to list it under, default keys the user can change, and what it runs. The keys are actions' bindings, so contexts, areas and modifiers work as above.

```ts
import { InputManager, Keymap, shortcut } from "@n3rdw1z4rd/core";
import { KeysPanel } from "@n3rdw1z4rd/core/smoke-ui/components";

const input = new InputManager({ updateOnInput: true, defaults: false });
const edit = input.addContext("edit", { when: () => editing });
const keys = new Keymap(input, JSON.parse(localStorage.getItem("keys") ?? "{}"));
keys.changed.subscribe(() => localStorage.setItem("keys", JSON.stringify(keys.toJSON())));

keys.add(input.main, "undo", "Undo", [shortcut("KeyZ", { mod: true })], undo, { group: "General", repeat: true });
keys.add(edit, "edit.extrude", "Extrude", [shortcut("KeyE")], extrude, { group: "Edit mode" });

menuItem.shortcut = keys.label("edit.extrude");   // "E", or what the user chose

// in a Settings window: lists the commands; click a key to change it
<KeysPanel keymap={keys} />
```

- **Changing keys:** `capture(id, index?)` waits for the next key with its modifiers (Esc cancels). `set`, `remove`, `reset(id?)` change them directly.
- **Clashes:** `conflicts(id, binding)` gives the other commands with that key that could run at the same time. That's the same context, or the main context and another of the same rank. A context that goes first on purpose, like an area or a higher priority, isn't a clash.
- **Saving:** `toJSON()` holds only what changed. A damaged save is ignored rather than breaking the app.

## Porting

Projects that use core input may have worked around what it couldn't do before. Each of these workarounds can now go:

| If your project… | Use instead |
|---|---|
| checks `event.modifiers` in callbacks to reject a longer shortcut (undo ignoring Ctrl+Shift+Z) | nothing: the most specific binding wins |
| binds each shortcut twice, with `ctrl` and with `meta` | `{ mod: true }` |
| listens for `keydown` itself to run a key only without modifiers | a binding with `{ ctrl: false, … }`, or nothing if a more specific binding already covers it |
| stops shortcuts while a dialog is open (`stopPropagation`, a global flag) | an `exclusive`, `stacked` context, pushed while it's open |
| routes keys or the wheel to the view under the pointer by hand | a context per view, with `element` |
| has a running tool grab the window's keys (typed numbers, Esc, Enter) | an `exclusive`, `stacked` context with `onKey` and its own actions |
| has its own `wheel` handler, mouse-vs-trackpad guess or Safari `gesture*` listeners | `scroll("mouse")`, `scroll("trackpad")`, `pinch()`, and `wheelMode` for the setting |
| tracks drags itself (`pointerdown` button checks, `movementX`) | `motion(button, modifiers)` |
| orbits, pans and zooms a view by hand, with its own mouse-or-trackpad setting | `ViewNavigation`, with `ControlsPanel` for the setting |
| makes a second canvas share `Input.instance` | `new Input(canvas)`, with `new InputManager({ input })` |
| adds modifiers to captured bindings by hand | `captureBinding({ modifiers: true })` |
| builds "⌘S" labels itself | `bindingLabel(binding)` (or pass `{ mac }` to choose) |
| has one `keydown` handler that checks modes, dialogs and modifiers before each shortcut | contexts with `when`, `shortcut()` bindings, and a `Keymap` for names, rebinding and saving |
| keeps the labels in its menus by hand | `keymap.label(id)` |

**What behaves differently.** These are the breaking changes, worth a minor version:
- **Specific bindings win.** A binding is now hidden by a more specific binding on the same input in the same context. Before, a binding's modifiers were only a minimum, so both fired. If a project relied on both firing (Ctrl+Shift+Z also running undo), add the longer shortcut to that action too.
- **`false` in a modifier** now means "must not be held". Before, it was the same as leaving it out.
- **`ActionPhase` has `'moved'`**, so a `switch` over phases may need a case for it.
- **A trackpad pinch** no longer sends `wheel` presses or counts in `pointer.wheelY`. It's a pinch now.
- **`bindingsEqual`** compares modifiers on mouse, wheel, motion and scroll bindings, and `mod`.
- **`Input`** can be constructed. Disposing one you made yourself leaves `Input.instance` alone.
- **`preventDefault` on keys** happens only when a context that gets the key binds it with the modifiers held. Before, any binding on that key's code kept it from the browser, Ctrl+R included.
- **Held modifiers** follow the key, button and wheel events' own flags. Before, only the modifier keys' own keydown and keyup counted.

**Porting steps:**
1. Keep `InputActionMap`, or rename it to `InputManager`; they are the same.
2. Move shortcuts that exist twice for Ctrl and Command to `mod`. Then delete the modifier checks in callbacks.
3. Replace dialog and tool key-blocking with stacked contexts, and per-view routing with area contexts.
4. Replace hand-written wheel, pinch and drag code with movement bindings.
5. Run your tests. A shortcut that used to fire alongside a longer one now won't.
