import { Observable } from '../observable';
import type { Action } from './action-map';
import { type GestureFrame, GestureRecognizer, type TouchPoint } from './gestures';
import { Input } from './input';
import { ANY, type ActionEvent, type ActionPhase, type DeviceQuery, InputContext, type InputContextOptions, type InputDevice } from './input-context';
import {
    type Binding, type ContinuousBinding, GAMEPAD_AXES, GAMEPAD_BUTTONS, type KeyModifiers, type MouseButton, type ScrollDevice,
    XR_AXES, XR_BUTTONS, type XRHand, controlId, isContinuous, isMacPlatform, modifiersOfBinding,
} from './bindings';
import { WheelClassifier, type WheelMode, classifyWheel } from './wheel';

/**
 * The kind of device the player last used, see {@link InputManager.lastDevice}.
 *
 * @category Input
 */
export type InputDeviceType = 'keyboard' | 'mouse' | 'pen' | 'touch' | 'gamepad' | 'xr';

/**
 * A connected gamepad, see {@link InputManager.gamepads}.
 *
 * @category Input
 */
export interface GamepadInfo {
    /** gamepad.index + 1 */
    device: InputDevice,
    /** the browser's description of the controller */
    id: string,
    /** uses the standard mapping (button names are reliable); others map by index */
    standard: boolean,
}

/**
 * The parts of a WebXR XRSession that InputManager reads (structural, so no WebXR typings are required).
 *
 * @category Input
 */
export interface XRSessionLike extends EventTarget {
    /** the session's controllers */
    readonly inputSources: Iterable<{
        /** `'left'` or `'right'`; other values are ignored */
        readonly handedness: string,
        /** buttons in {@link XR_BUTTONS} order (value 0..1) and axes in {@link XR_AXES} order (-1..1) */
        readonly gamepad?: {
            /** in {@link XR_BUTTONS} order */
            readonly buttons: readonly {
                /** held down */
                pressed: boolean,
                /** 0..1 (analog for triggers and squeeze) */
                value: number,
            }[],
            /** in {@link XR_AXES} order, -1..1 */
            readonly axes: readonly number[],
        } | null,
    }>,
}

/**
 * Mouse or pen state, see {@link InputManager.pointer}. Positions update on pointer events; deltas and
 * wheel totals on each {@link InputManager.update}.
 *
 * @property y pixels, relative to the target's top-left, y down
 * @property ndcY -1..1, y up
 * @property deltaY movement during the last frame, pixels
 * @property wheelY wheel movement during the last frame, in pixels (positive = down)
 * @property tiltY pen: degrees
 *
 * @category Input
 */
export interface PointerState {
    /** the kind of pointer that last moved or pressed */
    type: 'mouse' | 'pen',
    /** pixels, relative to the target's top-left */
    x: number, y: number,
    /** -1..1, y up (for raycasting) */
    ndcX: number, ndcY: number,
    /** movement during the last frame, pixels (works under pointer lock) */
    deltaX: number, deltaY: number,
    /** wheel movement during the last frame, in pixels */
    wheelX: number, wheelY: number,
    /** pen: 0..1 */
    pressure: number,
    /** pen: degrees */
    tiltX: number, tiltY: number,
}

/**
 * Options for {@link InputManager.captureBinding}.
 *
 * @category Input
 */
export interface CaptureOptions {
    /** KeyboardEvent.code that cancels (resolves null); `null` for none. Default 'Escape'. */
    cancelKey?: string | null,
    /** put held modifier keys into key, mouse and wheel bindings (Ctrl+S); default false */
    modifiers?: boolean,
    /** only accept these kinds of input; others are ignored and still reach actions */
    types?: Binding['type'][],
}


/**
 * Options for the {@link InputManager} constructor.
 *
 * @category Input
 */
export interface InputManagerOptions {
    /** where events come from, default {@link Input.instance}; set `input.target` to the canvas, or the app's root */
    input?: Input,
    /** add the ui_* actions to the main context. Default true. */
    defaults?: boolean,
    /** stop bound keys / the wheel from scrolling the page. Default true. */
    preventDefault?: boolean,
    /** no right-click menu on the target. Default true. */
    preventContextMenu?: boolean,
    /**
     * Run {@link InputManager.update} after every input event, so `onAction` callbacks fire as
     * keys and buttons go down and up: for apps and editors that have no frame loop (they render
     * only when something changes). Leave it off in games that call `update()` each frame.
     * Default false.
     */
    updateOnInput?: boolean,
    /** Mac rules for {@link KeyModifiers.mod} (Command, not Ctrl); default: whether this is a Mac */
    mac?: boolean,
    /** see {@link InputManager.wheelMode}; default 'auto' */
    wheelMode?: WheelMode,
}

// modifier keys as bits, left or right side
const SHIFT = 1, CTRL = 2, ALT = 4, META = 8;
const MODIFIER_KEYS: [code: string, bit: number][] = [
    ['ShiftLeft', SHIFT], ['ShiftRight', SHIFT], ['ControlLeft', CTRL], ['ControlRight', CTRL],
    ['AltLeft', ALT], ['AltRight', ALT], ['MetaLeft', META], ['MetaRight', META],
];
const modifiersOf = (bits: number): Required<Omit<KeyModifiers, 'mod'>> =>
    ({ shift: !!(bits & SHIFT), ctrl: !!(bits & CTRL), alt: !!(bits & ALT), meta: !!(bits & META) });
const eventBits = (e: { shiftKey?: boolean, ctrlKey?: boolean, altKey?: boolean, metaKey?: boolean }): number =>
    (e.shiftKey ? SHIFT : 0) | (e.ctrlKey ? CTRL : 0) | (e.altKey ? ALT : 0) | (e.metaKey ? META : 0);
const popcount = (bits: number): number => (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1) + ((bits >> 3) & 1);

interface ControlState {
    /** 0..1 */
    value: number,
    /** went down since the last update (so a press + release between frames still counts) */
    pressed: boolean,
    /** used to answer captureBinding(); ignored until released */
    suppressed: boolean,
    /** the modifier keys held when it last went down (bits) */
    mods: number,
    /** the context its press went to (undefined: not decided yet; null: none of them binds it) */
    owner?: InputContext | null,
    /** how many modifiers the owner's winning binding needs: its bindings that need fewer are hidden */
    level: number,
}

/** movement gathered between updates, by kind */
interface Stream {
    kind: 'motion' | 'scroll' | 'pinch' | 'touchDrag',
    device?: ScrollDevice,
    fingers?: 1 | 2,
    x: number,
    y: number,
    scale: number,
    mods: number,
}

const now = (): number => performance.now();

// indexed by PointerEvent.button
const MOUSE_BUTTONS: readonly MouseButton[] = ['left', 'middle', 'right', 'back', 'forward'];

const isEditable = (target: EventTarget | null): boolean => {
    const element = target as HTMLElement | null;
    const tag = element?.tagName;

    return !!element && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || element.isContentEditable === true);
};

const contains = (element: EventTarget, target: EventTarget | null | undefined): boolean =>
    !!target && (element === target || !!(element as Node).contains?.(target as Node));

/**
 * Input for games and apps alike, built on {@link Input}'s events: keys, buttons, mouse movement,
 * scrolling, pinches, touch, gamepads and VR controllers, bound to named actions in
 * {@link InputContext | contexts}.
 *
 * - **Contexts**: every manager has a main one ({@link InputManager.main}, whose actions the
 *   manager's own methods use); add more with {@link InputManager.addContext}. They get input in
 *   this order: the stack ({@link InputManager.push}, last pushed first), then contexts with an
 *   element that the pointer is over (or that holds the focus), then the rest; by priority within
 *   each. An exclusive context stops the order there. A press belongs to the first context that
 *   binds it; the ones below don't see it.
 * - **Modifiers**: a binding's modifiers must be held (or, `false`, must not be); left out, they
 *   aren't checked, but within a context the most specific binding on an input wins: Ctrl+Z hides Z.
 *   `mod` is Command on a Mac, Ctrl elsewhere.
 * - **Movement**: {@link motion}, {@link scroll}, {@link pinch} and {@link touchDrag} bindings give
 *   deltas, read with `getActionDelta` / `getActionScale` or the `moved` phase. Scrolling is told
 *   apart as a mouse wheel or a trackpad ({@link InputManager.wheelMode}); a trackpad pinch is a pinch.
 * - **Two ways to read it**: call {@link InputManager.update} once per frame and query actions
 *   (games), or pass `updateOnInput` and take callbacks as input happens (apps).
 *
 *     Input.instance.target = canvas;
 *
 *     const input = new InputManager();
 *     input.actions.add('jump', [key('Space'), pad('A')]);
 *
 *     // every frame, before game logic:
 *     input.update();
 *     if (input.isActionJustPressed('jump')) player.jump();
 *
 * Call `dispose()` to stop listening.
 *
 * @category Input
 */
export class InputManager {
    /** the context the manager's own action methods use (named 'main') */
    readonly main: InputContext;

    /** the main context's actions; holds the `ui_*` defaults unless {@link InputManagerOptions.defaults} is false */
    get actions() { return this.main.actions; }

    /** Thresholds for taps, swipes etc. can be tuned via `gestureRecognizer.thresholds`. */
    readonly gestureRecognizer = new GestureRecognizer();

    /**
     * Touch gestures from the last frame: `events` (each recognized gesture and where it happened,
     * e.g. the tap that triggered an action) and the two-finger values (pinch 1 / pan 0 / rotate 0
     * when not gesturing).
     */
    readonly gestures: Omit<GestureFrame, 'gestures'> = { events: [], pinch: 1, pan: { x: 0, y: 0 }, rotate: 0 };

    /** the {@link Input} events are read from */
    readonly input: Input;

    /** Fingers currently on the target. */
    get touches(): TouchPoint[] { return this.gestureRecognizer.touches; }

    /** the mouse or pen; not updated by touch */
    readonly pointer: PointerState = {
        type: 'mouse', x: 0, y: 0, ndcX: 0, ndcY: 0, deltaX: 0, deltaY: 0, wheelX: 0, wheelY: 0, pressure: 0, tiltX: 0, tiltY: 0,
    };

    /** notified when {@link InputManager.lastDevice} changes, e.g. to switch on-screen button prompts */
    readonly onDeviceChange = new Observable<InputDeviceType>();
    /** notified from update() when a gamepad is first seen */
    readonly onGamepadConnected = new Observable<GamepadInfo>();
    /** notified from update() when a gamepad goes away; its held controls are released */
    readonly onGamepadDisconnected = new Observable<GamepadInfo>();
    /** notified when {@link InputManager.scrollDevice} changes */
    readonly onScrollDeviceChange = new Observable<ScrollDevice>();

    /**
     * How scrolling is read: `'auto'` tells a mouse wheel from a trackpad by itself, `'mouse'` or
     * `'trackpad'` always take it as that (for a setting, when auto guesses wrong).
     */
    wheelMode: WheelMode;

    /** whether {@link KeyModifiers.mod} means Command (a Mac) or Ctrl */
    mac: boolean;

    private readonly _gamepads = new Map<InputDevice, Gamepad>();

    /** Connected gamepads, as found by the last update(). */
    get gamepads(): GamepadInfo[] {
        return [...this._gamepads].map(([device, gamepad]) => ({ device, id: gamepad.id, standard: gamepad.mapping === 'standard' }));
    }

    private _lastDevice: InputDeviceType = 'keyboard';
    private _scrollDevice: ScrollDevice = 'mouse';
    private _keyLabels?: ReadonlyMap<string, string>;

    private readonly _options: Required<Omit<InputManagerOptions, 'input' | 'mac' | 'wheelMode'>>;
    private readonly _listeners: [string, (...args: any[]) => void][] = [];

    private readonly _contexts: InputContext[] = [];
    private readonly _stack: InputContext[] = [];
    private _order: InputContext[] = [];

    // device -> control id -> state
    private readonly _controls = new Map<InputDevice, Map<string, ControlState>>([[0, new Map()]]);
    private readonly _warned = new Set<string>();

    private readonly _pending = { deltaX: 0, deltaY: 0, wheelX: 0, wheelY: 0 };
    private _streams: Stream[] = [];
    private readonly _wheel = new WheelClassifier();
    private _gestureScale = 1;

    // where the pointer is: the element under it (kept while a button is held), and client coordinates
    private _hover: EventTarget | null = null;
    private readonly _client = { x: 0, y: 0, known: false };

    private _capture?: { options: CaptureOptions, resolve: (binding: Binding | null) => void, modifier?: string };

    /** The kind of device that produced the most recent input (initially `'keyboard'`). */
    get lastDevice(): InputDeviceType { return this._lastDevice; }

    /** What the last scroll came from, as {@link InputManager.wheelMode} read it (initially `'mouse'`). */
    get scrollDevice(): ScrollDevice { return this._scrollDevice; }

    /** Whether the pointer is locked to the target, see {@link InputManager.lockPointer}. */
    get isPointerLocked(): boolean {
        return typeof document !== 'undefined' && document.pointerLockElement === this.input.target;
    }

    constructor(options: InputManagerOptions = {}) {
        this.input = options.input ?? Input.instance;
        this._options = {
            defaults: options.defaults ?? true,
            preventDefault: options.preventDefault ?? true,
            preventContextMenu: options.preventContextMenu ?? true,
            updateOnInput: options.updateOnInput ?? false,
        };
        this.mac = options.mac ?? isMacPlatform();
        this.wheelMode = options.wheelMode ?? 'auto';

        this.main = this.addContext('main');
        if (this._options.defaults) this.actions.addDefaults();
        if (this._options.preventContextMenu) this.input.disableContextMenu();

        this._listen('key_down', (e: KeyboardEvent) => this._onKeyDown(e));
        this._listen('key_repeat', (e: KeyboardEvent) => this._onKeyDown(e));
        this._listen('key_up', (e: KeyboardEvent) => this._onKeyUp(e));
        this._listen('button_down', (e: PointerEvent) => this._onButton(e, 1));
        this._listen('button_up', (e: PointerEvent) => this._onButton(e, 0));
        this._listen('pointer_move', (e: PointerEvent) => this._onPointerMove(e));
        this._listen('touch_down', (e: PointerEvent) => this._onTouchDown(e));
        this._listen('touch_move', (e: PointerEvent) => this._onTouchMove(e));
        this._listen('touch_up', (e: PointerEvent) => this._onTouchUp(e));
        this._listen('touch_cancel', (e: PointerEvent) => this.gestureRecognizer.cancel(e.pointerId));
        this._listen('mouse_wheel', (e: WheelEvent) => this._onWheel(e));
        this._listen('gesture_start', (e: Event) => this._onGesture(e, true));
        this._listen('gesture_change', (e: Event) => this._onGesture(e, false));
        this._listen('blur', () => this.releaseAll(0));
    }

    // ---- contexts ----

    /** Every context, in the order they were added (the main one first). */
    get contexts(): readonly InputContext[] { return this._contexts; }

    /** The contexts that got input in the last update, first to last. */
    get activeContexts(): readonly InputContext[] { return this._order; }

    /** Adds a context, see {@link InputContextOptions}. Names needn't be unique. */
    addContext(name: string, options: InputContextOptions = {}): InputContext {
        const context = new InputContext(this, name, options);
        this._contexts.push(context);
        return context;
    }

    /** The first context with this name, if any. */
    context(name: string): InputContext | undefined {
        return this._contexts.find((c) => c.name === name);
    }

    /** Removes a context (not the main one), with its callbacks; its held actions aren't released. */
    removeContext(context: InputContext): void {
        if (context === this.main) return;

        const i = this._contexts.indexOf(context);
        if (i >= 0) this._contexts.splice(i, 1);
        this.pop(context);
        context._listeners.length = 0;
        context._keyListeners.length = 0;
    }

    /**
     * Puts a context on top of the stack, above every other context (moving it there if it's
     * already on it): for a running tool or an open menu. Make it `exclusive` to keep everything
     * from the contexts below.
     */
    push(context: InputContext): void {
        this.pop(context);
        this._stack.push(context);
    }

    /** Takes a context off the stack (the top one if none is given). */
    pop(context?: InputContext): void {
        const i = context ? this._stack.indexOf(context) : this._stack.length - 1;
        if (i >= 0) this._stack.splice(i, 1);
    }

    // ---- frame ----

    /**
     * Call once per frame, before reading input (or let {@link InputManagerOptions.updateOnInput}
     * call it): polls devices and advances "just pressed" / "just released" by one frame. Action
     * callbacks fire from here.
     *
     * @param time current time in ms (e.g. the `requestAnimationFrame` timestamp), used for
     * gesture timing and auto-repeat; default `performance.now()`
     */
    update(time: number = now()): void {
        // pointer movement and wheel accumulated since the last frame
        this.pointer.deltaX = this._pending.deltaX;
        this.pointer.deltaY = this._pending.deltaY;
        this.pointer.wheelX = this._pending.wheelX;
        this.pointer.wheelY = this._pending.wheelY;
        this._pending.deltaX = this._pending.deltaY = this._pending.wheelX = this._pending.wheelY = 0;

        this._pollGamepads();
        this._pollXR();
        this._updateGestures(time);

        const streams = this._streams;
        this._streams = [];

        const order = this._route();
        this._order = order;
        for (const context of this._contexts) context._active = order.includes(context);

        this._resolveOwners(order);

        const devices = [...this._controls.keys()];
        const heldMods = this._heldMods();
        const fired: { context: InputContext, action: string, phase: ActionPhase, device: InputDevice, repeat: boolean, mods: number }[] = [];

        // the contexts in order, then the inactive ones (their held actions release)
        for (const context of [...order, ...this._contexts.filter((c) => !c._active)]) {
            const live = context._active;
            const owned = live ? this._streamShares(context, order, streams) : undefined;

            for (const name of context.actions.names) {
                const action = context.actions.get(name)!;

                let anyRaw = 0;
                // modifiers held when a binding's control went down this frame (-1: none went down)
                let anyPressMods = -1;

                for (const device of devices) {
                    let raw = 0;
                    let pressMods = -1;

                    if (live) {
                        for (const binding of action.bindings) {
                            if (isContinuous(binding)) continue;

                            const value = this._bindingValue(binding, device, context);
                            raw = Math.max(raw, value);

                            const control = this._controls.get(device)?.get(controlId(binding));
                            if (value > 0 && control?.pressed) pressMods = Math.max(0, pressMods) | control.mods;
                        }
                    }

                    anyRaw = Math.max(anyRaw, raw);
                    if (pressMods >= 0) anyPressMods = Math.max(0, anyPressMods) | pressMods;

                    const phase = context._advance(device, raw, action, time);
                    const state = context._stateOf(name, device)!;
                    if (phase) fired.push({ context, action: name, phase, device, repeat: state.repeated, mods: phase === 'pressed' && !state.repeated && pressMods >= 0 ? pressMods : heldMods });
                }

                const phase = context._advance(ANY, anyRaw, action, time);
                const state = context._stateOf(name, ANY)!;
                if (phase) fired.push({ context, action: name, phase, device: ANY, repeat: state.repeated, mods: phase === 'pressed' && !state.repeated && anyPressMods >= 0 ? anyPressMods : heldMods });

                // movement: device 0 and any
                const move = owned ? this._movement(action, context, owned) : { x: 0, y: 0, scale: 1 };
                for (const device of [0, ANY]) {
                    let s = context._stateOf(name, device);
                    if (!s) { context._advance(device, 0, action, time); s = context._stateOf(name, device)!; }
                    s.delta = { x: move.x, y: move.y };
                    s.scale = move.scale;
                }
                if (move.x !== 0 || move.y !== 0 || move.scale !== 1) {
                    fired.push({ context, action: name, phase: 'moved', device: 0, repeat: false, mods: heldMods });
                    fired.push({ context, action: name, phase: 'moved', device: ANY, repeat: false, mods: heldMods });
                }
            }
        }

        // presses are consumed once actions have seen them
        for (const controls of this._controls.values()) {
            for (const state of controls.values()) state.pressed = false;
        }

        for (const { context, action, phase, device, repeat, mods } of fired) {
            const state = context._stateOf(action, device);
            const local = this._localPointer(context);
            for (const listener of [...context._listeners]) {
                if (listener.action === action && listener.phase === phase && listener.device === device) {
                    listener.callback({
                        action, repeat, modifiers: modifiersOf(mods), context,
                        delta: phase === 'moved' && state ? { ...state.delta } : { x: 0, y: 0 },
                        scale: phase === 'moved' && state ? state.scale : 1,
                        x: local.x, y: local.y,
                    } satisfies ActionEvent);
                }
            }
        }
    }

    // ---- the main context's actions ----

    /** Whether the main context's action is held past its deadzone. Unknown actions return false (and warn once). */
    isActionPressed(action: string, query?: DeviceQuery): boolean { return this.main.isActionPressed(action, query); }

    /**
     * Whether the action became pressed in the last update(), or auto-repeated while held if the
     * action has {@link Action.repeat} (e.g. to keep walking while a direction is held).
     */
    isActionJustPressed(action: string, query?: DeviceQuery): boolean { return this.main.isActionJustPressed(action, query); }

    /** Whether the last update()'s press of the action was an auto-repeat rather than a new press. */
    isActionRepeated(action: string, query?: DeviceQuery): boolean { return this.main.isActionRepeated(action, query); }

    /** Whether the action was released in the last update(). */
    isActionJustReleased(action: string, query?: DeviceQuery): boolean { return this.main.isActionJustReleased(action, query); }

    /** 0..1, rescaled past the action's deadzone (analog triggers and sticks give values in between). */
    getActionStrength(action: string, query?: DeviceQuery): number { return this.main.getActionStrength(action, query); }

    /** 0..1 before the deadzone is applied. */
    getActionRawStrength(action: string, query?: DeviceQuery): number { return this.main.getActionRawStrength(action, query); }

    /** Movement in the last update, pixels, see {@link InputContext.getActionDelta}. */
    getActionDelta(action: string): { x: number, y: number } { return this.main.getActionDelta(action); }

    /** Pinch in the last update, see {@link InputContext.getActionScale}. */
    getActionScale(action: string): number { return this.main.getActionScale(action); }

    /** -1..1: `positive` minus `negative`. */
    getAxis(negative: string, positive: string, query?: DeviceQuery): number { return this.main.getAxis(negative, positive, query); }

    /** A 2D direction from four actions, see {@link InputContext.getVector}. */
    getVector(negativeX: string, positiveX: string, negativeY: string, positiveY: string, options: DeviceQuery & { deadzone?: number } = {}): { x: number, y: number } {
        return this.main.getVector(negativeX, positiveX, negativeY, positiveY, options);
    }

    /** Calls `callback` when the main context's action is pressed, released or moved, see {@link InputContext.onAction}. */
    onAction(action: string, phase: ActionPhase, callback: (event: ActionEvent) => void, query: DeviceQuery = {}): () => void {
        return this.main.onAction(action, phase, callback, query);
    }

    // ---- raw device state ----

    /** Whether a key (by `KeyboardEvent.code`) is held right now, regardless of actions. */
    isKeyPressed(code: string): boolean {
        return (this._controls.get(0)!.get(`key:${code}`)?.value ?? 0) > 0;
    }

    /** Whether a mouse or pen button is held right now, regardless of actions. */
    isMouseButtonPressed(button: MouseButton): boolean {
        return (this._controls.get(0)!.get(`mouse:${button}`)?.value ?? 0) > 0;
    }

    /**
     * Releases every held key and button, on one device or all. Keyboard, mouse and touch (device 0)
     * are released automatically when the window loses focus, since their release events get lost.
     */
    releaseAll(device?: InputDevice): void {
        if (device === undefined || device === 0) this.gestureRecognizer.clear();

        for (const [d, controls] of this._controls) {
            if (device !== undefined && d !== device) continue;

            for (const state of controls.values()) {
                state.value = 0;
                state.suppressed = false;
                state.owner = undefined;
            }
        }
    }

    // ---- pointer lock ----

    /** Requests pointer lock on the target (browsers only allow it from a user gesture, e.g. a click). */
    lockPointer(): void {
        (this.input.target as Element).requestPointerLock?.();
    }

    /** Exits pointer lock if the target holds it. */
    unlockPointer(): void {
        if (this.isPointerLocked) document.exitPointerLock();
    }

    // ---- rebinding ----

    /**
     * Waits for the next input and resolves with a binding for it, for rebinding menus. Resolves
     * `null` if the cancel key is pressed or another capture starts. The captured press doesn't
     * trigger any actions. With `modifiers`, held modifier keys go into the binding (Ctrl+S), and a
     * modifier key on its own is captured when it's let go.
     */
    captureBinding(options: CaptureOptions = {}): Promise<Binding | null> {
        this.cancelCapture();

        return new Promise(resolve => {
            this._capture = { options, resolve };
        });
    }

    /** Ends a pending {@link InputManager.captureBinding}, resolving it with `null`. */
    cancelCapture(): void {
        const capture = this._capture;

        this._capture = undefined;
        capture?.resolve(null);
    }

    /**
     * Loads the keyboard layout (where supported, e.g. Chromium) so {@link bindingLabel} names keys
     * as printed on the player's keyboard: KeyW is "Z" on AZERTY.
     */
    async loadKeyboardLayout(): Promise<ReadonlyMap<string, string> | undefined> {
        const keyboard = (globalThis.navigator as { keyboard?: { getLayoutMap?: () => Promise<ReadonlyMap<string, string>> } } | undefined)?.keyboard;

        try {
            this._keyLabels = await keyboard?.getLayoutMap?.();
        } catch {
            this._keyLabels = undefined;
        }

        return this._keyLabels;
    }

    /** The layout loaded by {@link InputManager.loadKeyboardLayout}, if any: `KeyboardEvent.code` to printed key. */
    get keyLabels(): ReadonlyMap<string, string> | undefined { return this._keyLabels; }

    /** Removes all event listeners and action callbacks, cancels any capture and detaches XR. */
    dispose(): void {
        for (const [type, listener] of this._listeners) this.input.off(type, listener);

        this._listeners.length = 0;
        for (const context of this._contexts) {
            context._listeners.length = 0;
            context._keyListeners.length = 0;
        }
        this.cancelCapture();
        this.detachXR();
    }

    // ---- internals ----

    private _listen(type: string, listener: (...args: any[]) => void) {
        // (updateOnInput: each event is taken in, then update() fires the callbacks it caused)
        const handler = this._options.updateOnInput ? (...args: any[]) => { listener(...args); this.update(); } : listener;
        this.input.on(type, handler);
        this._listeners.push([type, handler]);
    }

    /** the contexts that get input now, first to last */
    private _route(): InputContext[] {
        const focused = typeof document !== 'undefined' ? document.activeElement : null;
        const over = (c: InputContext) => !c.element || contains(c.element, this._hover) || (!!focused && focused !== document.body && contains(c.element, focused));
        const rank = (a: InputContext, b: InputContext) =>
            (a.element ? 0 : 1) - (b.element ? 0 : 1) || b.priority - a.priority || this._contexts.indexOf(a) - this._contexts.indexOf(b);

        const stacked = [...this._stack].reverse().filter((c) => c._live && this._contexts.includes(c));
        const rest = this._contexts.filter((c) => c._live && !c.stacked && !this._stack.includes(c) && over(c)).sort(rank);
        const order = [...stacked, ...rest];

        const cut = order.findIndex((c) => c.exclusive);
        return cut >= 0 ? order.slice(0, cut + 1) : order;
    }

    /** `need` and `forbid` bits of a binding's modifiers */
    private _bits(m: KeyModifiers | undefined): { need: number, forbid: number } {
        if (!m) return { need: 0, forbid: 0 };
        const modBit = this.mac ? META : CTRL;
        const bit = (v: boolean | undefined, b: number, want: boolean) => (v === want ? b : 0);
        const need = bit(m.shift, SHIFT, true) | bit(m.ctrl, CTRL, true) | bit(m.alt, ALT, true) | bit(m.meta, META, true) | bit(m.mod, modBit, true);
        const forbid = bit(m.shift, SHIFT, false) | bit(m.ctrl, CTRL, false) | bit(m.alt, ALT, false) | bit(m.meta, META, false) | bit(m.mod, modBit, false);
        return { need, forbid };
    }

    private _modsMatch(m: KeyModifiers | undefined, held: number): boolean {
        const { need, forbid } = this._bits(m);
        return (held & need) === need && (held & forbid) === 0;
    }

    private _specificity(binding: Binding): number {
        return popcount(this._bits(modifiersOfBinding(binding)).need);
    }

    /** the control a press binding (or a drag's button) rests on */
    private static _pressId(binding: Binding): string | undefined {
        if (binding.type === 'motion') return binding.button ? `mouse:${binding.button}` : undefined;
        return isContinuous(binding) ? undefined : controlId(binding);
    }

    /** gives each new press to the first context that binds it, and notes how specific the winner is */
    private _resolveOwners(order: InputContext[]): void {
        for (const controls of this._controls.values()) {
            for (const [id, state] of controls) {
                if (!state.pressed || state.owner !== undefined) continue;

                state.owner = null;
                state.level = 0;

                for (const context of order) {
                    let level = -1;
                    for (const name of context.actions.names) {
                        for (const binding of context.actions.get(name)!.bindings) {
                            if (InputManager._pressId(binding) !== id || !this._modsMatch(modifiersOfBinding(binding), state.mods)) continue;
                            level = Math.max(level, this._specificity(binding));
                        }
                    }
                    if (level >= 0) {
                        state.owner = context;
                        state.level = level;
                        break;
                    }
                }
            }
        }
    }

    private _controlValue(device: InputDevice, id: string): number {
        const state = this._controls.get(device)?.get(id);

        if (!state || state.suppressed) return 0;

        // pressed and already released again since the last frame: still counts as one press
        return state.pressed && state.value < 0.5 ? 1 : state.value;
    }

    private _bindingValue(binding: Binding, device: InputDevice, context: InputContext): number {
        const id = controlId(binding);
        const value = this._controlValue(device, id);

        if (value === 0) return 0;

        const control = this._controls.get(device)?.get(id);
        if (control?.owner && control.owner !== context) return 0;
        if (control?.owner === context && this._specificity(binding) < control.level) return 0;

        const modifiers = modifiersOfBinding(binding);
        if (!modifiers) return value;

        // held now, or held when this key went down (Shift let go before the frame still counts)
        let now = 0;
        for (const [code, bit] of MODIFIER_KEYS) if (this._controlValue(0, `key:${code}`) > 0) now |= bit;
        const atPress = control?.pressed ? control.mods : now;

        const { need, forbid } = this._bits(modifiers);

        return ((now | atPress) & need) === need && (atPress & forbid) === 0 ? value : 0;
    }

    /** which streams go to `context`, and at what level (the first context in order that binds one takes it) */
    private _streamShares(context: InputContext, order: InputContext[], streams: Stream[]): Map<Stream, number> {
        const shares = new Map<Stream, number>();

        for (const stream of streams) {
            for (const c of order) {
                const level = this._streamLevel(c, stream);
                if (level < 0) continue;
                if (c === context) shares.set(stream, level);
                break;
            }
        }

        return shares;
    }

    /** the most specific binding of `context` on `stream` (-1: none) */
    private _streamLevel(context: InputContext, stream: Stream): number {
        let level = -1;
        for (const name of context.actions.names) {
            for (const binding of context.actions.get(name)!.bindings) {
                if (this._streamMatch(binding, stream)) level = Math.max(level, this._specificity(binding));
            }
        }
        return level;
    }

    private _streamMatch(binding: Binding, stream: Stream): boolean {
        switch (binding.type) {
            case 'motion': return stream.kind === 'motion' && !binding.button && this._modsMatch(binding.modifiers, stream.mods);
            case 'scroll': return stream.kind === 'scroll' && (!binding.device || binding.device === stream.device) && this._modsMatch(binding.modifiers, stream.mods);
            case 'pinch': return stream.kind === 'pinch';
            case 'touchDrag': return stream.kind === 'touchDrag' && binding.fingers === stream.fingers;
            default: return false;
        }
    }

    /** an action's movement this update: its share of the streams, and drags with buttons it owns */
    private _movement(action: Action, context: InputContext, shares: Map<Stream, number>): { x: number, y: number, scale: number } {
        let x = 0, y = 0, scale = 1;
        const used = new Set<Stream>();

        for (const binding of action.bindings) {
            if (!isContinuous(binding)) continue;
            const k = (binding as ContinuousBinding).scale ?? 1;

            // a drag: the button is held, and its press went to this context
            if (binding.type === 'motion' && binding.button) {
                const control = this._controls.get(0)!.get(`mouse:${binding.button}`);
                if (!control || control.value <= 0 || control.suppressed) continue;
                if (control.owner && control.owner !== context) continue;
                if (control.owner === context && this._specificity(binding) < control.level) continue;
                if (!this._modsMatch(binding.modifiers, control.mods)) continue;
                x += this.pointer.deltaX * k;
                y += this.pointer.deltaY * k;
                continue;
            }

            for (const [stream, level] of shares) {
                if (used.has(stream) || !this._streamMatch(binding, stream) || this._specificity(binding) < level) continue;
                used.add(stream);
                if (stream.kind === 'pinch') scale *= Math.pow(stream.scale, k);
                else { x += stream.x * k; y += stream.y * k; }
            }
        }

        return { x, y, scale };
    }

    /** @internal the pointer in a context's element's coordinates */
    _localPointer(context: InputContext): { x: number, y: number } {
        if (!this._client.known) return { x: this.pointer.x, y: this.pointer.y };
        const element = (context.element ?? this.input.target) as Element;
        const rect = element.getBoundingClientRect?.();
        return { x: this._client.x - (rect?.left ?? 0), y: this._client.y - (rect?.top ?? 0) };
    }

    private _addStream(stream: Omit<Stream, 'x' | 'y' | 'scale' | 'mods'> & Partial<Stream>): void {
        const last = this._streams.find((s) => s.kind === stream.kind && s.device === stream.device && s.fingers === stream.fingers && s.mods === (stream.mods ?? 0));
        if (last) {
            last.x += stream.x ?? 0;
            last.y += stream.y ?? 0;
            last.scale *= stream.scale ?? 1;
        } else {
            this._streams.push({ x: 0, y: 0, scale: 1, mods: 0, ...stream });
        }
    }

    private _isBound(predicate: (binding: Binding) => boolean): boolean {
        for (const context of this._contexts) {
            if (!context._live) continue;
            for (const name of context.actions.names) {
                if (context.actions.get(name)!.bindings.some(predicate)) return true;
            }
        }

        return false;
    }

    private _control(device: InputDevice, binding: Binding): ControlState {
        let controls = this._controls.get(device);
        if (!controls) this._controls.set(device, controls = new Map());

        const id = controlId(binding);

        let state = controls.get(id);
        if (!state) controls.set(id, state = { value: 0, pressed: false, suppressed: false, mods: 0, level: 0 });

        return state;
    }

    /** Updates a held control (key, button, axis direction: 0..1); `binding` describes it for captureBinding(). */
    protected _setControl(device: InputDevice, binding: Binding, value: number): void {
        const state = this._control(device, binding);
        const wasDown = state.value >= 0.5;

        state.value = value;

        if (value >= 0.5 && !wasDown) {
            if (this._tryCapture(binding)) state.suppressed = true;
            else { state.pressed = true; state.mods = this._heldMods(); state.owner = undefined; }
        }

        if (value === 0) state.suppressed = false;
    }

    /** A one-frame press with no held state: wheel steps, gestures. */
    protected _pulse(device: InputDevice, binding: Binding, mods = this._heldMods()): void {
        const state = this._control(device, binding);

        if (!this._tryCapture(binding)) { state.pressed = true; state.mods = mods; state.owner = undefined; }
    }

    /** the keyboard's modifier keys held right now (bits); they apply to every device's presses (Shift + click) */
    private _heldMods(): number {
        const keys = this._controls.get(0);
        let bits = 0;

        if (keys) for (const [code, bit] of MODIFIER_KEYS) if ((keys.get(`key:${code}`)?.value ?? 0) > 0) bits |= bit;

        return bits;
    }

    private _tryCapture(binding: Binding): boolean {
        const capture = this._capture;

        if (!capture) return false;

        const types = capture.options.types;
        const cancelKey = capture.options.cancelKey === undefined ? 'Escape' : capture.options.cancelKey;
        const cancelled = binding.type === 'key' && binding.code === cancelKey;

        if (!cancelled && types && !types.includes(binding.type)) return false;

        if (!cancelled && capture.options.modifiers) {
            // a modifier key waits: on its own, it's captured when let go
            const code = binding.type === 'key' ? binding.code : undefined;
            if (code && MODIFIER_KEYS.some(([c]) => c === code)) {
                capture.modifier = code;
                return true;
            }
            if (binding.type === 'key' || binding.type === 'mouse' || binding.type === 'wheel') {
                const held = modifiersOf(this._heldMods());
                const modifiers: KeyModifiers = {};
                for (const k of ['shift', 'ctrl', 'alt', 'meta'] as const) if (held[k]) modifiers[k] = true;
                if (Object.keys(modifiers).length) binding = { ...binding, modifiers };
            }
        }

        this._capture = undefined;
        capture.resolve(cancelled ? null : binding);

        return true;
    }

    private _setLastDevice(type: InputDeviceType): void {
        if (type === this._lastDevice) return;

        this._lastDevice = type;
        this.onDeviceChange.notify(type);
    }

    // ---- gamepads ----

    /**
     * Vibrates a gamepad (where supported). Magnitudes are 0..1; `strong` defaults to 1, `weak` to
     * `strong`, `duration` to 200 ms.
     */
    rumble(device: InputDevice, options: { strong?: number, weak?: number, duration?: number } = {}): void {
        const actuator = (this._gamepads.get(device) as (Gamepad & { vibrationActuator?: { playEffect?: (type: string, params: object) => Promise<unknown> } }) | undefined)?.vibrationActuator;

        actuator?.playEffect?.('dual-rumble', {
            startDelay: 0,
            duration: options.duration ?? 200,
            strongMagnitude: options.strong ?? 1,
            weakMagnitude: options.weak ?? options.strong ?? 1,
        })?.catch(() => { });
    }

    // gamepads must be polled; there are no events for button or stick changes
    private _pollGamepads(): void {
        const navigator = globalThis.navigator as Navigator | undefined;
        const pads = navigator?.getGamepads?.() ?? [];
        const seen = new Set<InputDevice>();

        for (const gamepad of pads) {
            if (!gamepad || !gamepad.connected) continue;

            const device = gamepad.index + 1;
            const isNew = !this._gamepads.has(device);

            seen.add(device);
            this._gamepads.set(device, gamepad);

            if (isNew) this.onGamepadConnected.notify({ device, id: gamepad.id, standard: gamepad.mapping === 'standard' });

            let active = false;

            for (let i = 0; i < GAMEPAD_BUTTONS.length && i < gamepad.buttons.length; i++) {
                const button = gamepad.buttons[i];
                // analog triggers report `pressed` past the browser's own threshold; trust `value`
                // when there is one, and `pressed` only for buttons that report no value
                const value = button.value > 0 ? button.value : button.pressed ? 1 : 0;

                this._setControl(device, { type: 'pad', button: GAMEPAD_BUTTONS[i] }, value);
                active ||= value >= 0.5;
            }

            for (let i = 0; i < GAMEPAD_AXES.length && i < gamepad.axes.length; i++) {
                const value = gamepad.axes[i];

                this._setControl(device, { type: 'padAxis', axis: GAMEPAD_AXES[i], direction: 1 }, Math.max(0, value));
                this._setControl(device, { type: 'padAxis', axis: GAMEPAD_AXES[i], direction: -1 }, Math.max(0, -value));
                active ||= Math.abs(value) >= 0.5;
            }

            if (active) this._setLastDevice('gamepad');
        }

        for (const [device, gamepad] of this._gamepads) {
            if (seen.has(device)) continue;

            // disconnected: release everything it held (released callbacks fire this frame)
            for (const state of this._controls.get(device)?.values() ?? []) {
                state.value = 0;
            }

            this._gamepads.delete(device);
            this.onGamepadDisconnected.notify({ device, id: gamepad.id, standard: gamepad.mapping === 'standard' });
        }
    }

    // ---- touch ----

    private _updateGestures(time: number): void {
        const frame = this.gestureRecognizer.update(time);

        this.gestures.events = frame.events;
        this.gestures.pinch = frame.pinch;
        this.gestures.pan = frame.pan;
        this.gestures.rotate = frame.rotate;

        for (const name of frame.gestures) {
            this._pulse(0, { type: 'gesture', gesture: name });
        }

        if (frame.pinch !== 1) this._addStream({ kind: 'pinch', scale: frame.pinch });
        if (frame.pan.x !== 0 || frame.pan.y !== 0) this._addStream({ kind: 'touchDrag', fingers: 2, x: frame.pan.x, y: frame.pan.y });
    }

    // ---- VR controllers ----

    private _xrSession?: XRSessionLike;
    private _xrEnd?: () => void;
    private readonly _xrHeld = new Set<string>(); // control ids the controllers currently drive

    /** The session set by {@link InputManager.attachXR}, until detached or ended. */
    get xrSession(): XRSessionLike | undefined { return this._xrSession; }

    /**
     * Reads VR controller buttons and sticks from a WebXR session (e.g. `renderer.xr.getSession()`)
     * into the action map. Controller poses stay with three.js (`renderer.xr.getController(i)`).
     * XR controller state only updates during XR frames, so call update() from the XR animation
     * loop (`renderer.setAnimationLoop`). Detaches automatically when the session ends.
     */
    attachXR(session: XRSessionLike): void {
        this.detachXR();

        this._xrSession = session;
        this._xrEnd = () => this.detachXR();
        session.addEventListener('end', this._xrEnd);
    }

    /** Stops reading the XR session and releases its controls. */
    detachXR(): void {
        if (this._xrSession && this._xrEnd) this._xrSession.removeEventListener('end', this._xrEnd);

        this._xrSession = undefined;
        this._xrEnd = undefined;
        this._releaseXR(new Set());
    }

    private _pollXR(): void {
        const session = this._xrSession;

        if (!session) return;

        const held = new Set<string>();
        let active = false;

        for (const source of session.inputSources) {
            const hand = source.handedness as XRHand;
            const gamepad = source.gamepad;

            if ((hand !== 'left' && hand !== 'right') || !gamepad) continue;

            for (let i = 0; i < XR_BUTTONS.length && i < gamepad.buttons.length; i++) {
                const button = gamepad.buttons[i];
                const value = button.value > 0 ? button.value : button.pressed ? 1 : 0;
                const binding: Binding = { type: 'xr', hand, button: XR_BUTTONS[i] };

                this._setControl(0, binding, value);
                held.add(controlId(binding));
                active ||= value >= 0.5;
            }

            for (let i = 0; i < XR_AXES.length && i < gamepad.axes.length; i++) {
                const value = gamepad.axes[i];

                for (const direction of [1, -1] as const) {
                    const binding: Binding = { type: 'xrAxis', hand, axis: XR_AXES[i], direction };

                    this._setControl(0, binding, Math.max(0, value * direction));
                    held.add(controlId(binding));
                }

                active ||= Math.abs(value) >= 0.5;
            }
        }

        // a controller that went away (switched off, hand tracking took over) releases its controls
        this._releaseXR(held);

        for (const id of held) this._xrHeld.add(id);

        if (active) this._setLastDevice('xr');
    }

    private _releaseXR(keep: Set<string>): void {
        const controls = this._controls.get(0)!;

        for (const id of this._xrHeld) {
            if (keep.has(id)) continue;

            const state = controls.get(id);
            if (state) state.value = 0;

            this._xrHeld.delete(id);
        }
    }

    // ---- keyboard ----

    /**
     * Makes the held modifier keys agree with an event's own flags (shiftKey…): a modifier let
     * go while the page wasn't listening (another window, a menu) no longer counts, and one held
     * when the page got the focus does. Only the event's flags are sure.
     */
    private _syncModifiers(event: { code?: string, shiftKey?: boolean, ctrlKey?: boolean, altKey?: boolean, metaKey?: boolean }): void {
        const flags: [boolean | undefined, string, string][] = [
            [event.shiftKey, 'ShiftLeft', 'ShiftRight'], [event.ctrlKey, 'ControlLeft', 'ControlRight'],
            [event.altKey, 'AltLeft', 'AltRight'], [event.metaKey, 'MetaLeft', 'MetaRight'],
        ];
        for (const [on, left, right] of flags) {
            if (on === undefined || event.code === left || event.code === right) continue;
            const l = this._control(0, { type: 'key', code: left }), r = this._control(0, { type: 'key', code: right });
            if (!on) { l.value = 0; r.value = 0; }
            else if (l.value < 0.5 && r.value < 0.5) l.value = 1;
        }
    }

    private _onKeyDown(event: KeyboardEvent): void {
        if (isEditable(event.target)) return;

        this._syncModifiers(event);

        // (only where a context that gets the key binds it with these modifiers: an R binding
        // leaves Ctrl+R to the browser, and a turned-off context's keys do nothing)
        if (this._options.preventDefault && !this._capture) {
            const held = eventBits(event);
            const bound = this._route().some((c) => c.actions.names.some((name) => c.actions.get(name)!.bindings.some((b) =>
                b.type === 'key' && b.code === event.code && this._modsMatch(b.modifiers, held))));
            if (bound) event.preventDefault();
        } else if (this._capture) {
            event.preventDefault();
        }

        this._setLastDevice('keyboard');

        // typed input, for the active contexts that take it
        if (!this._capture) {
            for (const context of this._route()) {
                if (context._keyListeners.some((listener) => listener(event) === true)) {
                    event.preventDefault();
                    break;
                }
            }
        }

        if (event.repeat) return;

        this._setControl(0, { type: 'key', code: event.code }, 1);
    }

    private _onKeyUp(event: KeyboardEvent): void {
        this._syncModifiers(event);

        // (on a Mac, keys let go while Command is held send no keyup: they go up with it)
        if (event.code === 'MetaLeft' || event.code === 'MetaRight') {
            for (const [id, state] of this._controls.get(0) ?? []) {
                if (id.startsWith('key:') && !MODIFIER_KEYS.some(([code]) => id === `key:${code}`) && state.value > 0) state.value = 0;
            }
        }
        const capture = this._capture;
        if (capture?.modifier === event.code) {
            this._capture = undefined;
            capture.resolve({ type: 'key', code: event.code });
            this._control(0, { type: 'key', code: event.code }).suppressed = false;
        } else if (capture?.modifier) {
            capture.modifier = undefined;
        }

        this._setControl(0, { type: 'key', code: event.code }, 0);
    }

    // ---- mouse and pen ----

    private _anyButtonHeld(): boolean {
        for (const button of MOUSE_BUTTONS) if (this.isMouseButtonPressed(button)) return true;
        return false;
    }

    /** where the pointer is, and which element is under it (kept while a button is held, so a drag stays with its area) */
    private _track(event: PointerEvent | WheelEvent, pressing = false): void {
        if (event.clientX !== undefined) {
            this._client.x = event.clientX;
            this._client.y = event.clientY;
            this._client.known = true;
        }
        if (pressing || !this._anyButtonHeld()) this._hover = event.target;
    }

    private _updatePointer(event: PointerEvent): void {
        this.pointer.type = event.pointerType === 'pen' ? 'pen' : 'mouse';
        this.pointer.x = this.input.pointerPosition.x;
        this.pointer.y = this.input.pointerPosition.y;
        this.pointer.ndcX = this.input.pointerPositionNdc.x;
        this.pointer.ndcY = this.input.pointerPositionNdc.y;
        this.pointer.pressure = event.pressure ?? 0;
        this.pointer.tiltX = event.tiltX ?? 0;
        this.pointer.tiltY = event.tiltY ?? 0;
    }

    private _local(event: PointerEvent): { x: number, y: number } {
        const rect = (this.input.target as Element).getBoundingClientRect?.();

        return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
    }

    // mouse and pen buttons; Input also reports the primary finger as button 0, which touch handles itself
    private _onButton(event: PointerEvent, value: number): void {
        this._syncModifiers(event);
        if (event.pointerType === 'touch') return;

        this._track(event, value > 0 && !this._anyButtonHeld());
        this._updatePointer(event);
        this._setLastDevice(event.pointerType === 'pen' ? 'pen' : 'mouse');

        const button = MOUSE_BUTTONS[event.button];

        if (button) this._setControl(0, { type: 'mouse', button }, value);
    }

    private _onPointerMove(event: PointerEvent): void {
        if (event.pointerType === 'touch') return;

        this._track(event);
        this._updatePointer(event);
        this._setLastDevice(event.pointerType === 'pen' ? 'pen' : 'mouse');

        const dx = event.movementX ?? 0, dy = event.movementY ?? 0;
        this._pending.deltaX += dx;
        this._pending.deltaY += dy;
        if (dx !== 0 || dy !== 0) this._addStream({ kind: 'motion', x: dx, y: dy, mods: this._heldMods() });
    }

    private _onTouchDown(event: PointerEvent): void {
        const { x, y } = this._local(event);

        if (this.gestureRecognizer.touches.length === 0) this._track(event, true);
        this.gestureRecognizer.down(event.pointerId, x, y, now());
        this._setLastDevice('touch');
    }

    private _onTouchMove(event: PointerEvent): void {
        const { x, y } = this._local(event);
        const touches = this.gestureRecognizer.touches;

        if (touches.length === 1 && touches[0].id === event.pointerId) {
            this._addStream({ kind: 'touchDrag', fingers: 1, x: x - touches[0].x, y: y - touches[0].y });
        }

        this.gestureRecognizer.move(event.pointerId, x, y);
    }

    private _onTouchUp(event: PointerEvent): void {
        const { x, y } = this._local(event);

        this.gestureRecognizer.up(event.pointerId, x, y, now());
    }

    private _onWheel(event: WheelEvent & { wheelDeltaY?: number }): void {
        this._syncModifiers(event);
        this._track(event);

        // a trackpad pinch: Chrome and Firefox send it as a wheel with ctrlKey (no key is held)
        const mode = this.wheelMode;
        const pinching = event.ctrlKey && event.deltaMode === 0 && mode !== 'mouse'
            && (mode === 'trackpad' || !Number.isInteger(event.deltaY) || classifyWheel(event));
        if (pinching) {
            if (this._options.preventDefault && this._isBound((b) => b.type === 'pinch')) event.preventDefault();
            this._addStream({ kind: 'pinch', scale: Math.exp(-event.deltaY * 0.01) });
            return;
        }

        const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1; // lines / pages -> pixels
        const dx = event.deltaX * scale;
        const dy = event.deltaY * scale;

        this._pending.wheelX += dx;
        this._pending.wheelY += dy;

        const device = this._wheel.device(event, mode);
        if (device !== this._scrollDevice) {
            this._scrollDevice = device;
            this.onScrollDeviceChange.notify(device);
        }
        this._addStream({ kind: 'scroll', device, x: dx, y: dy, mods: eventBits(event) });

        if (this._options.preventDefault && this._isBound((b) => b.type === 'wheel' || b.type === 'scroll')) {
            event.preventDefault();
        }

        if (dy < 0) this._pulse(0, { type: 'wheel', direction: 'up' }, eventBits(event));
        if (dy > 0) this._pulse(0, { type: 'wheel', direction: 'down' }, eventBits(event));
        if (dx < 0) this._pulse(0, { type: 'wheel', direction: 'left' }, eventBits(event));
        if (dx > 0) this._pulse(0, { type: 'wheel', direction: 'right' }, eventBits(event));
    }

    // Safari's trackpad pinch
    private _onGesture(event: Event & { scale?: number }, start: boolean): void {
        if (this._options.preventDefault && this._isBound((b) => b.type === 'pinch')) event.preventDefault();
        if (start) { this._gestureScale = 1; return; }

        const scale = event.scale ?? 1;
        if (this._gestureScale > 0 && scale > 0) this._addStream({ kind: 'pinch', scale: scale / this._gestureScale });
        this._gestureScale = scale;
    }
}
