import { ActionMap, type Action } from './action-map';
import type { KeyModifiers } from './bindings';
import type { InputManager } from './input-manager';

/**
 * 0 = keyboard, mouse, pen, touch and VR; 1, 2, ... = gamepads.
 *
 * @category Input
 */
export type InputDevice = number;

/**
 * When an {@link InputContext.onAction} callback fires: as the action becomes pressed, as it's
 * released, or (for motion, scroll, pinch and touch-drag bindings) in each update that moved it.
 *
 * @category Input
 */
export type ActionPhase = 'pressed' | 'released' | 'moved';

/**
 * Passed to {@link InputContext.onAction} callbacks.
 *
 * @category Input
 */
export interface ActionEvent {
    /** the action's name */
    action: string,
    /** an auto-repeat of a held action (see {@link ActionRepeat}), not a new press */
    repeat: boolean,
    /**
     * The modifier keys that were held when the press happened, even if they were let go again
     * before update() (a quick Shift + arrow between two frames). For auto-repeats, releases and
     * movement: the ones held now.
     */
    modifiers: Required<Omit<KeyModifiers, 'mod'>>,
    /** movement since the last update, pixels (motion, scroll, touch drag); 0, 0 for a press */
    delta: { x: number, y: number },
    /** pinch since the last update: above 1, fingers apart; 1 for anything else */
    scale: number,
    /** the pointer, pixels from the context's element's top-left (or the input target's) */
    x: number,
    /** the pointer, pixels from the context's element's top-left (or the input target's) */
    y: number,
    /** the context the action belongs to */
    context: InputContext,
}

/**
 * Restricts an action query to one {@link InputDevice}; without it, any device counts.
 *
 * @category Input
 */
export interface DeviceQuery {
    /** only this device; default: any */
    device?: InputDevice,
}

/**
 * Options for {@link InputManager.addContext}.
 *
 * @category Input
 */
export interface InputContextOptions {
    /**
     * An area of the page (a view, a panel): the context only gets input while the pointer is
     * over it, or focus is inside it, and keeps a drag that started in it until the buttons are
     * let go. Default: none, the whole page.
     */
    element?: EventTarget,
    /** among contexts of the same kind (areas, or whole-page), higher goes first. Default 0. */
    priority?: number,
    /**
     * Contexts below this one get no input at all while it's active: for a running tool, a
     * dialog or a pause menu. Default false.
     */
    exclusive?: boolean,
    /** only gets input while on the stack ({@link InputContext.push}): for a running tool or a menu. Default false. */
    stacked?: boolean,
    /** default true */
    enabled?: boolean,
    /**
     * Asked as input arrives: while it returns false the context gets nothing, as if turned off.
     * For a state that lives elsewhere: a mode (edit or object), or "no dialog is open".
     */
    when?: () => boolean,
}

/** @internal */
export interface ActionState {
    raw: number,
    strength: number,
    pressed: boolean,
    wasPressed: boolean,
    /** auto-repeated in the last update */
    repeated: boolean,
    /** ms; when the next auto-repeat is due */
    nextRepeat: number,
    /** movement in the last update */
    delta: { x: number, y: number },
    /** pinch in the last update */
    scale: number,
}

/** @internal */
export const ANY: InputDevice = -1;

/**
 * A set of actions that get input together: the game while playing, the pause menu, one view of
 * an editor, a running tool. Contexts are made by {@link InputManager.addContext}; the manager
 * decides which ones are active and in what order (see {@link InputManager}), and an input that
 * an active context uses doesn't reach the ones below it.
 *
 * ```ts
 * const view = input.addContext('view', { element: canvas });
 * view.actions.add('orbit', [motion('middle'), scroll('trackpad')]);
 * view.onAction('orbit', 'moved', (e) => camera.orbit(e.delta.x, e.delta.y));
 * ```
 *
 * @category Input
 */
export class InputContext {
    /** this context's actions */
    readonly actions = new ActionMap();
    /** the manager it belongs to */
    readonly manager: InputManager;
    /** its name, as given to {@link InputManager.addContext} */
    readonly name: string;
    /** see {@link InputContextOptions.element} */
    element?: EventTarget;
    /** see {@link InputContextOptions.priority} */
    priority: number;
    /** see {@link InputContextOptions.exclusive} */
    exclusive: boolean;
    /** see {@link InputContextOptions.stacked} */
    stacked: boolean;
    /** turned off, it gets no input (its held actions are released at the next update) */
    enabled: boolean;
    /** see {@link InputContextOptions.when} */
    when?: () => boolean;

    /** @internal */ readonly _states = new Map<string, Map<InputDevice, ActionState>>();
    /** @internal */ readonly _listeners: { action: string, phase: ActionPhase, device: InputDevice, callback: (event: ActionEvent) => void }[] = [];
    /** @internal */ readonly _keyListeners: ((event: KeyboardEvent) => boolean | void)[] = [];
    private readonly _warned = new Set<string>();
    /** @internal whether it got input in the last update */
    _active = false;

    /** @internal (use {@link InputManager.addContext}) */
    constructor(manager: InputManager, name: string, options: InputContextOptions = {}) {
        this.manager = manager;
        this.name = name;
        this.element = options.element;
        this.priority = options.priority ?? 0;
        this.exclusive = options.exclusive ?? false;
        this.stacked = options.stacked ?? false;
        this.enabled = options.enabled ?? true;
        this.when = options.when;
    }

    /** @internal enabled, and its `when` (if any) says yes */
    get _live(): boolean { return this.enabled && (this.when?.() ?? true); }

    /** Whether it got input in the last update (enabled, and not shadowed or out of the pointer's area). */
    get active(): boolean { return this._active; }

    /** Puts it on top of the manager's stack, above every other context, see {@link InputManager.push}. */
    push(): this {
        this.manager.push(this);
        return this;
    }

    /** Takes it off the manager's stack. */
    pop(): this {
        this.manager.pop(this);
        return this;
    }

    /** Removes it from the manager, with its callbacks. */
    dispose(): void {
        this.manager.removeContext(this);
    }

    /** The pointer, in pixels from this context's element's top-left (or the input target's). */
    get pointer(): { x: number, y: number } {
        return this.manager._localPointer(this);
    }

    // ---- actions ----

    /** Whether the action is held past its deadzone. Unknown actions return false (and warn once). */
    isActionPressed(action: string, query?: DeviceQuery): boolean {
        return this._state(action, query)?.pressed ?? false;
    }

    /**
     * Whether the action became pressed in the last update(), or auto-repeated while held if the
     * action has {@link Action.repeat} (e.g. to keep walking while a direction is held).
     */
    isActionJustPressed(action: string, query?: DeviceQuery): boolean {
        const state = this._state(action, query);
        return !!state && state.pressed && (!state.wasPressed || state.repeated);
    }

    /** Whether the last update()'s press of the action was an auto-repeat rather than a new press. */
    isActionRepeated(action: string, query?: DeviceQuery): boolean {
        return this._state(action, query)?.repeated ?? false;
    }

    /** Whether the action was released in the last update(). */
    isActionJustReleased(action: string, query?: DeviceQuery): boolean {
        const state = this._state(action, query);
        return !!state && !state.pressed && state.wasPressed;
    }

    /** 0..1, rescaled past the action's deadzone (analog triggers and sticks give values in between). */
    getActionStrength(action: string, query?: DeviceQuery): number {
        return this._state(action, query)?.strength ?? 0;
    }

    /** 0..1 before the deadzone is applied. */
    getActionRawStrength(action: string, query?: DeviceQuery): number {
        return this._state(action, query)?.raw ?? 0;
    }

    /** Movement in the last update from the action's motion, scroll and touch-drag bindings, pixels. */
    getActionDelta(action: string): { x: number, y: number } {
        const d = this._state(action)?.delta;
        return d ? { x: d.x, y: d.y } : { x: 0, y: 0 };
    }

    /** Pinch in the last update from the action's pinch bindings: above 1, fingers apart; 1 for none. */
    getActionScale(action: string): number {
        return this._state(action)?.scale ?? 1;
    }

    /** -1..1: `positive` minus `negative`. */
    getAxis(negative: string, positive: string, query?: DeviceQuery): number {
        return this.getActionStrength(positive, query) - this.getActionStrength(negative, query);
    }

    /**
     * A 2D direction from four actions, with a circular deadzone and length at most 1 (diagonals
     * aren't faster). Y is positive towards `positiveY`, as in Godot's get_vector("left", "right", "up", "down").
     *
     * @param options.deadzone default: the average of the four actions' deadzones
     * @returns `x` and `y` in -1..1; `{ x: 0, y: 0 }` inside the deadzone
     */
    getVector(negativeX: string, positiveX: string, negativeY: string, positiveY: string, options: DeviceQuery & { deadzone?: number } = {}): {
        /** -1..1, positive towards `positiveX` */
        x: number,
        /** -1..1, positive towards `positiveY` */
        y: number,
    } {
        const names = [negativeX, positiveX, negativeY, positiveY];
        const raw = names.map(name => this.getActionRawStrength(name, options));

        const deadzone = options.deadzone
            ?? names.reduce((sum, name) => sum + (this.actions.get(name)?.deadzone ?? 0), 0) / 4;

        let x = raw[1] - raw[0];
        let y = raw[3] - raw[2];

        const length = Math.hypot(x, y);

        if (length <= deadzone) return { x: 0, y: 0 };

        const scale = (Math.min(length, 1) - deadzone) / (1 - deadzone) / length;

        x *= scale;
        y *= scale;

        return { x, y };
    }

    /**
     * Calls `callback` when the action is pressed, released or moved (during update(), or as the
     * input happens with {@link InputManagerOptions.updateOnInput}). With {@link Action.repeat},
     * `'pressed'` also fires on each auto-repeat, with `event.repeat` set. Returns an unsubscribe
     * function.
     */
    onAction(action: string, phase: ActionPhase, callback: (event: ActionEvent) => void, query: DeviceQuery = {}): () => void {
        const listener = { action, phase, device: query.device ?? ANY, callback };

        this._listeners.push(listener);

        return () => {
            const i = this._listeners.indexOf(listener);
            if (i >= 0) this._listeners.splice(i, 1);
        };
    }

    /**
     * Calls `callback` with each key pressed (and auto-repeated) while this context is active,
     * before actions: for typed input, like numbers typed into a running tool. Return `true` to
     * keep the key from the contexts below. Keys typed into text fields never arrive. Returns an
     * unsubscribe function.
     */
    onKey(callback: (event: KeyboardEvent) => boolean | void): () => void {
        this._keyListeners.push(callback);

        return () => {
            const i = this._keyListeners.indexOf(callback);
            if (i >= 0) this._keyListeners.splice(i, 1);
        };
    }

    // ---- internals ----

    /** @internal */
    _state(action: string, query?: DeviceQuery): ActionState | undefined {
        if (!this.actions.has(action)) {
            if (!this._warned.has(action)) {
                this._warned.add(action);
                console.warn(`InputContext "${this.name}": unknown action "${action}"`);
            }

            return undefined;
        }

        return this._states.get(action)?.get(query?.device ?? ANY);
    }

    /** @internal: one update for one device; returns the phase to report, a press (new or auto-repeated) or a release */
    _advance(device: InputDevice, raw: number, action: Action, time: number): ActionPhase | undefined {
        const deadzone = action.deadzone;

        let states = this._states.get(action.name);
        if (!states) this._states.set(action.name, states = new Map());

        let state = states.get(device);
        if (!state) states.set(device, state = { raw: 0, strength: 0, pressed: false, wasPressed: false, repeated: false, nextRepeat: 0, delta: { x: 0, y: 0 }, scale: 1 });

        state.wasPressed = state.pressed;
        state.repeated = false;
        state.raw = raw;
        state.pressed = raw > 0 && raw >= deadzone;
        state.strength = !state.pressed ? 0 : deadzone >= 1 ? 1 : Math.min(1, (raw - deadzone) / (1 - deadzone));

        // a digital press always reads as full strength, even with a large deadzone
        if (state.pressed && raw >= 1) state.strength = 1;

        if (state.pressed !== state.wasPressed) {
            if (state.pressed && action.repeat) state.nextRepeat = time + action.repeat.delay;

            return state.pressed ? 'pressed' : 'released';
        }

        // held: repeat at most once per update, and never in a burst to catch up after a stall
        if (state.pressed && action.repeat && time >= state.nextRepeat) {
            const next = state.nextRepeat + action.repeat.interval;

            state.repeated = true;
            state.nextRepeat = next > time ? next : time + action.repeat.interval;

            return 'pressed';
        }

        return undefined;
    }

    /** @internal */
    _stateOf(action: string, device: InputDevice): ActionState | undefined {
        return this._states.get(action)?.get(device);
    }
}
