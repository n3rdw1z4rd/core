import { InputManager, type InputManagerOptions } from './input-manager';

/**
 * Options for the {@link InputActionMap} constructor: the same as {@link InputManagerOptions}.
 *
 * @category Input
 */
export type InputActionMapOptions = InputManagerOptions;

/**
 * Game input with a Godot-style action map: an {@link InputManager} by its older name, for code
 * that reads one set of actions. Its `actions`, queries and `onAction` are the main context's.
 *
 *     Input.instance.target = canvas;
 *
 *     const controls = new InputActionMap();
 *     controls.actions.add('jump', [key('Space'), pad('A')]);
 *
 *     // every frame, before game logic:
 *     controls.update();
 *     if (controls.isActionJustPressed('jump')) player.jump();
 *
 * Call `dispose()` to stop listening.
 *
 * @category Input
 */
export class InputActionMap extends InputManager {}
