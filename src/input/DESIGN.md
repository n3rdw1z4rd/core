# Input design

The user's guide is `docs/guide/input.md`, and its Porting section lists what changed. This file is for working on the code.

## Layers

- **`input.ts`: `Input`.** DOM events become named events (`key_down`, `button_down`, `pointer_move`, `mouse_wheel`, `gesture_change`, …).
  - There's one shared instance (`Input.instance`), and more can be made for other elements.
  - Keys are read from the window. Pointer, wheel and gesture events are read from the target.
- **`bindings.ts`.** Plain JSON bindings: presses (key, mouse, wheel, pad, padAxis, gesture, xr, xrAxis) and movement (motion, scroll, pinch, touchDrag).
- **`action-map.ts`: `ActionMap`.** Named actions with bindings, deadzone and repeat, saved as `ActionMapJSON`. Project files store these, so the format must keep loading.
- **`input-context.ts`: `InputContext`.** One set of actions, with their per-device state, callbacks, `onKey` and queries.
- **`input-manager.ts`: `InputManager`.** The devices:
  - control state per device (0 = keyboard, mouse, touch and VR; 1+ = gamepads)
  - movement streams, gamepad and XR polling, gestures, capture
  - the routing of input to contexts
- **`input-action-map.ts`: `InputActionMap`.** Only the old name for `InputManager`.

## update()

1. Take in the movement gathered since the last update, poll gamepads and XR, and update gestures.
2. **Route.** The order is the stack (enabled, last pushed first), then enabled contexts that aren't `stacked`: areas the pointer is over first, then by priority, then by the order they were added. The order is cut after the first exclusive context.
3. **Owners.** Each control pressed since the last update gets an owner: the first context in the order with a binding on it whose modifiers match the ones held at the press. A drag binding (`motion` with a button) counts as a binding on its button. `level` is the most modifiers that context's matching bindings need. The owner stays until the control is let go and pressed again.
4. **Each context** (the inactive ones read zero, so their held actions release):
   - Press bindings read their control's value only if the control's owner is this context, or no context binds it. Bindings that need fewer modifiers than `level` are hidden.
   - Movement: each stream (motion, scroll per device, pinch, touch drag) goes to the first context in the order that binds it, at that context's most specific matching level. Drags read the frame's pointer movement while their button is held and owned by this context, with the modifiers held at the press.
5. Clear the presses, then fire the callbacks in context order.

`updateOnInput` runs `update()` after each input event: that's the event-driven mode for apps.

## Rules worth keeping

- Modifiers: `true` must be held, `false` must not be, left out isn't checked. The most specific binding wins within a context.
- `mod` resolves to Meta on a Mac and Ctrl elsewhere (`InputManager.mac`).
- Scrolling's mouse-or-trackpad guess is decided by the first event of a gesture (`WheelClassifier`). Ctrl + wheel is a pinch unless it reads as a mouse notch.
- Typing into text fields never reaches actions or `onKey`.
- `Input` captures the pointer only for a press on its target itself (a canvas). Capturing a press on a control inside it would retarget the pointerup, and the control's click would never fire.
- A context's `when` is asked as routing happens (each update and each key), so it can read state kept anywhere.
- Held modifiers follow each key, button and wheel event's flags (`_syncModifiers`); a Mac's Command keyup also lets go of the keys pressed with it.
- `preventDefault` on a key only where a routed context binds it with the held modifiers.
- `Keymap` is a layer on top: it adds names, groups, defaults and saving to actions it puts in contexts; routing is the manager's.
