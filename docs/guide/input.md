# Input

Two layers: `Input` turns DOM events into named events, and `InputActionMap` turns those into game actions.

## Input

`Input` is event-based and needs no frame loop, so it suits apps, editors and turn-based games alike.

```ts
import { Input } from "@n3rdw1z4rd/core";

const input = Input.instance;
input.target = canvas;   // pointer positions are measured on it (keys are always read from window)

input.on("keyw_down", "arrowup_down", () => move(0, -1));
input.on("space_pressed", wait);   // released within inputThreshold ms
input.on("button0_clicked", () => select(input.pointerPosition));   // not after a drag
input.on("pointer_move", () => {
    if (input.isButtonDown(0)) pan(input.pointerDelta.x, input.pointerDelta.y);
});
input.on("mouse_wheel", (ev: WheelEvent) => zoom(ev.deltaY));
```

## Action maps

`InputActionMap` adds a Godot-style action map on top, for games that read input once per frame. Game code asks about actions, not keys or buttons, so rebinding and new devices don't touch it.

```ts
import { InputActionMap, gesture, key, pad, padAxis, xr } from "@n3rdw1z4rd/core";

const controls = new InputActionMap();   // reads Input.instance; has ui_accept, ui_cancel, ui_left, … built in

controls.actions.add("jump", [key("Space"), pad("A"), gesture("tap"), xr("right", "primary")]);
controls.actions.add("move_left", [key("KeyA"), padAxis("leftX", -1)]);
// … move_right, move_forward, move_back

// once per frame, before game logic
controls.update();

if (controls.isActionJustPressed("jump")) player.jump();
const move = controls.getVector("move_left", "move_right", "move_forward", "move_back");
```

- **Devices:** keyboard, mouse and pen, touch gestures, gamepads (each its own device, for local multiplayer) and WebXR controllers (`controls.attachXR(session)`) all feed the same actions.
- **Repeat:** `{ repeat: true }` keeps a held action pressing again, like a held key in a text field. The `ui_*` directions repeat by default.
- **Gestures:** `controls.gestures.events` says where the last frame's taps and swipes happened.
- **Rebinding:** `controls.actions.toJSON()` and `load()` save and restore bindings, and `controls.captureBinding()` waits for the next input, for rebinding menus.

### Without a frame loop

Apps and editors can pass `updateOnInput: true`. `update()` then runs after every input event, so `onAction` callbacks fire as keys go down:

```ts
const shortcuts = new InputActionMap({ updateOnInput: true });
shortcuts.actions.add("undo", [key("KeyZ", { ctrl: true })]);
shortcuts.onAction("undo", "pressed", undo);
```

A binding's modifiers are a minimum (Ctrl+Shift+Z also counts as Ctrl+Z); the callback's `modifiers` say what was held.
