// Bindings are plain JSON-serializable objects, so action maps (and players' rebinds) can be saved.

/**
 * Modifier keys for a key, mouse, wheel, motion or scroll {@link Binding} (left or right side).
 * `true` means it must be held, `false` that it must not be, and a modifier left out isn't
 * checked: a binding without `shift` still fires while Shift is held, unless a binding on the same
 * input that does need Shift matches too (the most specific one wins, so Ctrl+Z hides Z).
 *
 * @category Input
 */
export interface KeyModifiers {
    /** Shift */
    shift?: boolean,
    /** Ctrl */
    ctrl?: boolean,
    /** Alt (Option on a Mac) */
    alt?: boolean,
    /** Meta (the Windows key, Command on a Mac) */
    meta?: boolean,
    /** the platform's shortcut key: Command on a Mac, Ctrl elsewhere */
    mod?: boolean,
}

/**
 * A mouse or pen button, as numbered by `PointerEvent.button` (0 to 4).
 *
 * @category Input
 */
export type MouseButton = 'left' | 'middle' | 'right' | 'back' | 'forward';
/**
 * A mouse wheel direction.
 *
 * @category Input
 */
export type WheelDirection = 'up' | 'down' | 'left' | 'right';

/**
 * What scrolled: a mouse wheel or a trackpad's two fingers. Browsers don't say, so
 * {@link classifyWheel} tells them apart.
 *
 * @category Input
 */
export type ScrollDevice = 'mouse' | 'trackpad';

/**
 * W3C "standard" gamepad mapping, in button-index order (Xbox names; on PlayStation A = Cross,
 * B = Circle, X = Square, Y = Triangle).
 *
 * @category Input
 */
export const GAMEPAD_BUTTONS = [
    'A', 'B', 'X', 'Y',
    'LB', 'RB', 'LT', 'RT',
    'Select', 'Start',
    'LS', 'RS', // stick presses
    'DpadUp', 'DpadDown', 'DpadLeft', 'DpadRight',
    'Home',
] as const;

/**
 * A gamepad button name from {@link GAMEPAD_BUTTONS}.
 *
 * @category Input
 */
export type GamepadButton = typeof GAMEPAD_BUTTONS[number];

/**
 * Standard-mapping gamepad stick axes, in axis-index order; Y is positive downwards.
 *
 * @category Input
 */
export const GAMEPAD_AXES = ['leftX', 'leftY', 'rightX', 'rightY'] as const; // Y is positive downwards

/**
 * A gamepad axis name from {@link GAMEPAD_AXES}.
 *
 * @category Input
 */
export type GamepadAxis = typeof GAMEPAD_AXES[number];

/**
 * The touch gestures recognized by {@link GestureRecognizer}.
 *
 * @category Input
 */
export const GESTURES = [
    'tap', 'doubleTap', 'longPress',
    'swipeLeft', 'swipeRight', 'swipeUp', 'swipeDown',
    'pinchIn', 'pinchOut',
] as const;

/**
 * A gesture name from {@link GESTURES}.
 *
 * @category Input
 */
export type Gesture = typeof GESTURES[number];

/**
 * Which hand a VR controller is held in.
 *
 * @category Input
 */
export type XRHand = 'left' | 'right';

/**
 * WebXR "xr-standard" controller buttons, in button-index order; A/X and B/Y are the
 * primary/secondary face buttons of each hand.
 *
 * @category Input
 */
export const XR_BUTTONS = ['trigger', 'squeeze', 'touchpad', 'thumbstick', 'primary', 'secondary'] as const;

/**
 * A VR controller button name from {@link XR_BUTTONS}.
 *
 * @category Input
 */
export type XRButton = typeof XR_BUTTONS[number];

/**
 * WebXR "xr-standard" controller axes (touchpad, thumbstick), in axis-index order; Y is positive downwards.
 *
 * @category Input
 */
export const XR_AXES = ['padX', 'padY', 'thumbX', 'thumbY'] as const; // Y is positive downwards

/**
 * A VR controller axis name from {@link XR_AXES}.
 *
 * @category Input
 */
export type XRAxis = typeof XR_AXES[number];

/**
 * A keyboard key, made with {@link key}.
 *
 * @category Input
 */
export interface KeyBinding {
    /** always 'key' */
    type: 'key',
    /** `KeyboardEvent.code`, e.g. 'KeyW' (layout independent) */
    code: string,
    /** modifiers that must also be held, see {@link KeyModifiers} */
    modifiers?: KeyModifiers,
}

/**
 * A mouse (or pen) button, made with {@link mouse}.
 *
 * @category Input
 */
export interface MouseBinding {
    /** always 'mouse' */
    type: 'mouse',
    /** which button */
    button: MouseButton,
    /** modifiers that must (or must not) be held, see {@link KeyModifiers} */
    modifiers?: KeyModifiers,
}

/**
 * A wheel direction, made with {@link wheel}.
 *
 * @category Input
 */
export interface WheelBinding {
    /** always 'wheel' */
    type: 'wheel',
    /** which way the wheel moves */
    direction: WheelDirection,
    /** modifiers that must (or must not) be held, see {@link KeyModifiers} */
    modifiers?: KeyModifiers,
}

/**
 * Mouse or pen movement, made with {@link motion}: a continuous binding, read as a delta with
 * {@link InputContext.getActionDelta} or the `moved` phase. With `button`, only while that button
 * is held (a drag), and the button's press belongs to this binding's context.
 *
 * @category Input
 */
export interface MotionBinding {
    /** always 'motion' */
    type: 'motion',
    /** only while this button is held */
    button?: MouseButton,
    /** see {@link KeyModifiers} */
    modifiers?: KeyModifiers,
    /** multiplies the movement (pixels), default 1 */
    scale?: number,
}

/**
 * Scrolling (a mouse wheel or two fingers on a trackpad), made with {@link scroll}: a
 * continuous binding, as pixels. A pinch is never scrolling, see {@link PinchBinding}.
 *
 * @category Input
 */
export interface ScrollBinding {
    /** always 'scroll' */
    type: 'scroll',
    /** only from this kind of device; default either */
    device?: ScrollDevice,
    /** see {@link KeyModifiers} */
    modifiers?: KeyModifiers,
    /** multiplies the scroll (pixels), default 1 */
    scale?: number,
}

/**
 * A pinch, made with {@link pinch}: on a trackpad (Ctrl + wheel in Chrome and Firefox, gesture
 * events in Safari) or with two fingers on a touch screen. Continuous: read as a scale factor
 * with {@link InputContext.getActionScale} (above 1: fingers apart, zoom in).
 *
 * @category Input
 */
export interface PinchBinding {
    /** always 'pinch' */
    type: 'pinch',
    /** raises the factor to this power, default 1 (2: twice as fast) */
    scale?: number,
}

/**
 * Fingers dragging on a touch screen, made with {@link touchDrag}: continuous, as pixels (two
 * fingers: their midpoint).
 *
 * @category Input
 */
export interface TouchDragBinding {
    /** always 'touchDrag' */
    type: 'touchDrag',
    /** how many fingers */
    fingers: 1 | 2,
    /** multiplies the movement (pixels), default 1 */
    scale?: number,
}

/**
 * A gamepad button (standard mapping), made with {@link pad}.
 *
 * @category Input
 */
export interface PadBinding {
    /** always 'pad' */
    type: 'pad',
    /** button name from the standard mapping */
    button: GamepadButton,
}

/**
 * One half of a gamepad stick axis, made with {@link padAxis}.
 *
 * @category Input
 */
export interface PadAxisBinding {
    /** always 'padAxis' */
    type: 'padAxis',
    /** which stick axis */
    axis: GamepadAxis,
    /** 1 = positive half (right / down), -1 = negative half (left / up) */
    direction: 1 | -1,
}

/**
 * A touch gesture, made with {@link gesture}.
 *
 * @category Input
 */
export interface GestureBinding {
    /** always 'gesture' */
    type: 'gesture',
    /** which gesture */
    gesture: Gesture,
}

/**
 * A VR controller button, made with {@link xr}.
 *
 * @category Input
 */
export interface XRBinding {
    /** always 'xr' */
    type: 'xr',
    /** which controller */
    hand: XRHand,
    /** button name from the xr-standard mapping */
    button: XRButton,
}

/**
 * One half of a VR controller axis, made with {@link xrAxis}.
 *
 * @category Input
 */
export interface XRAxisBinding {
    /** always 'xrAxis' */
    type: 'xrAxis',
    /** which controller */
    hand: XRHand,
    /** which touchpad or thumbstick axis */
    axis: XRAxis,
    /** 1 = positive half (right / down), -1 = negative half (left / up) */
    direction: 1 | -1,
}

/**
 * One physical input that can trigger an action: a plain, JSON-serializable object, usually made
 * with {@link key}, {@link mouse}, {@link wheel}, {@link pad}, {@link padAxis}, {@link gesture},
 * {@link xr} or {@link xrAxis}. `type` selects the variant.
 *
 * @category Input
 */
export type Binding = KeyBinding | MouseBinding | WheelBinding | PadBinding
    | PadAxisBinding | GestureBinding | XRBinding | XRAxisBinding
    | MotionBinding | ScrollBinding | PinchBinding | TouchDragBinding;

/**
 * The bindings that give movement rather than a press: read with {@link InputContext.getActionDelta}
 * and {@link InputContext.getActionScale}, or the `moved` phase.
 *
 * @category Input
 */
export type ContinuousBinding = MotionBinding | ScrollBinding | PinchBinding | TouchDragBinding;

/**
 * Whether a binding gives movement (motion, scroll, pinch, touch drag) rather than a press.
 *
 * @category Input
 */
export const isContinuous = (binding: Binding): binding is ContinuousBinding =>
    binding.type === 'motion' || binding.type === 'scroll' || binding.type === 'pinch' || binding.type === 'touchDrag';

/**
 * A physical key, by `KeyboardEvent.code` (layout independent: 'KeyW' is W on QWERTY, Z on AZERTY).
 *
 * @category Input
 */
export const key = (code: string, modifiers?: KeyModifiers): KeyBinding =>
    modifiers ? { type: 'key', code, modifiers } : { type: 'key', code };

/**
 * A keyboard shortcut that needs exactly these modifiers: `shortcut('KeyZ', { mod: true })` is
 * Ctrl+Z (⌘Z on a Mac) and not Ctrl+Shift+Z; `shortcut('KeyZ')` is Z alone, not Alt+Z or Ctrl+Z.
 * For an app's keys, where each combination does one thing; {@link key} leaves modifiers it isn't
 * given unchecked, as a game wants.
 *
 * @category Input
 */
export const shortcut = (code: string, modifiers: { mod?: boolean, shift?: boolean, alt?: boolean } = {}): KeyBinding => {
    const { mod = false, shift = false, alt = false } = modifiers;
    return key(code, mod ? { mod: true, shift, alt } : { mod: false, ctrl: false, meta: false, shift, alt });
};

/**
 * A mouse (or pen) button.
 *
 * @category Input
 */
export const mouse = (button: MouseButton, modifiers?: KeyModifiers): MouseBinding =>
    modifiers ? { type: 'mouse', button, modifiers } : { type: 'mouse', button };

/**
 * A wheel direction: pressed for one frame whenever the wheel moves that way.
 *
 * @category Input
 */
export const wheel = (direction: WheelDirection, modifiers?: KeyModifiers): WheelBinding =>
    modifiers ? { type: 'wheel', direction, modifiers } : { type: 'wheel', direction };

/**
 * Mouse or pen movement; with `button`, a drag with that button, e.g. `motion('middle')` to
 * orbit and `motion('middle', { shift: true })` to pan.
 *
 * @category Input
 */
export const motion = (button?: MouseButton, modifiers?: KeyModifiers, scale?: number): MotionBinding =>
    strip({ type: 'motion', button, modifiers, scale });

/**
 * Scrolling, from either device or only `device`, e.g. `scroll('trackpad')` to orbit with two
 * fingers and `scroll('mouse')` to zoom with the wheel.
 *
 * @category Input
 */
export const scroll = (device?: ScrollDevice, modifiers?: KeyModifiers, scale?: number): ScrollBinding =>
    strip({ type: 'scroll', device, modifiers, scale });

/**
 * A pinch on a trackpad or touch screen.
 *
 * @category Input
 */
export const pinch = (scale?: number): PinchBinding => strip({ type: 'pinch', scale });

/**
 * One or two fingers dragging on a touch screen.
 *
 * @category Input
 */
export const touchDrag = (fingers: 1 | 2, scale?: number): TouchDragBinding => strip({ type: 'touchDrag', fingers, scale });

// (left-out options stay out of the JSON)
function strip<T extends object>(binding: T): T {
    for (const k of Object.keys(binding) as (keyof T)[]) if (binding[k] === undefined) delete binding[k];
    return binding;
}

/**
 * A gamepad button (standard mapping).
 *
 * @category Input
 */
export const pad = (button: GamepadButton): PadBinding => ({ type: 'pad', button });

/**
 * One direction of a gamepad stick axis, e.g. padAxis('leftX', -1) for "left stick left".
 *
 * @category Input
 */
export const padAxis = (axis: GamepadAxis, direction: 1 | -1): PadAxisBinding => ({ type: 'padAxis', axis, direction });

/**
 * A touch gesture.
 *
 * @category Input
 */
export const gesture = (name: Gesture): GestureBinding => ({ type: 'gesture', gesture: name });

/**
 * A VR controller button.
 *
 * @category Input
 */
export const xr = (hand: XRHand, button: XRButton): XRBinding => ({ type: 'xr', hand, button });

/**
 * One direction of a VR controller axis.
 *
 * @category Input
 */
export const xrAxis = (hand: XRHand, axis: XRAxis, direction: 1 | -1): XRAxisBinding => ({ type: 'xrAxis', hand, axis, direction });

/**
 * Identifies the physical control behind a binding (modifiers aside), e.g. `'key:KeyW'` or
 * `'padAxis:leftX:-1'`.
 *
 * @category Input
 */
export function controlId(binding: Binding): string {
    switch (binding.type) {
        case 'key': return `key:${binding.code}`;
        case 'mouse': return `mouse:${binding.button}`;
        case 'wheel': return `wheel:${binding.direction}`;
        case 'pad': return `pad:${binding.button}`;
        case 'padAxis': return `padAxis:${binding.axis}:${binding.direction}`;
        case 'gesture': return `gesture:${binding.gesture}`;
        case 'xr': return `xr:${binding.hand}:${binding.button}`;
        case 'xrAxis': return `xrAxis:${binding.hand}:${binding.axis}:${binding.direction}`;
        case 'motion': return binding.button ? `motion:${binding.button}` : 'motion';
        case 'scroll': return binding.device ? `scroll:${binding.device}` : 'scroll';
        case 'pinch': return 'pinch';
        case 'touchDrag': return `touchDrag:${binding.fingers}`;
    }
}

/**
 * The modifiers a binding has, if its kind takes them.
 *
 * @category Input
 */
export const modifiersOfBinding = (binding: Binding): KeyModifiers | undefined =>
    binding.type === 'key' || binding.type === 'mouse' || binding.type === 'wheel' || binding.type === 'motion' || binding.type === 'scroll'
        ? binding.modifiers : undefined;

/**
 * Whether this is a Mac (or an iPad), where {@link KeyModifiers.mod} is Command and labels use ⌘.
 *
 * @category Input
 */
export function isMacPlatform(): boolean {
    const nav = globalThis.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
    const platform = nav?.userAgentData?.platform || nav?.platform || '';
    return /mac|iphone|ipad|ipod/i.test(platform);
}

/**
 * Whether two bindings refer to the same control; key bindings must also require the same modifiers
 * (a missing modifier counts as `false`).
 *
 * @category Input
 */
export function bindingsEqual(a: Binding, b: Binding): boolean {
    if (controlId(a) !== controlId(b)) return false;

    const ma = modifiersOfBinding(a) ?? {};
    const mb = modifiersOfBinding(b) ?? {};

    return !!ma.shift === !!mb.shift && !!ma.ctrl === !!mb.ctrl && !!ma.alt === !!mb.alt && !!ma.meta === !!mb.meta && !!ma.mod === !!mb.mod;
}

const KEY_NAMES: Record<string, string> = {
    Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
    Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`', Delete: 'Delete', Home: 'Home', End: 'End',
    PageUp: 'Page Up', PageDown: 'Page Down', NumpadDecimal: 'Numpad .', NumpadAdd: 'Numpad +',
    NumpadSubtract: 'Numpad -', NumpadMultiply: 'Numpad *', NumpadDivide: 'Numpad /',
    Space: 'Space', Enter: 'Enter', NumpadEnter: 'Numpad Enter', Escape: 'Esc', Tab: 'Tab', Backspace: 'Backspace',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl',
    AltLeft: 'Left Alt', AltRight: 'Right Alt', MetaLeft: 'Left Meta', MetaRight: 'Right Meta',
};

const AXIS_NAMES: Record<string, [string, string]> = {
    leftX: ['Left Stick Left', 'Left Stick Right'], leftY: ['Left Stick Up', 'Left Stick Down'],
    rightX: ['Right Stick Left', 'Right Stick Right'], rightY: ['Right Stick Up', 'Right Stick Down'],
    padX: ['Touchpad Left', 'Touchpad Right'], padY: ['Touchpad Up', 'Touchpad Down'],
    thumbX: ['Thumbstick Left', 'Thumbstick Right'], thumbY: ['Thumbstick Up', 'Thumbstick Down'],
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Options for {@link bindingLabel}.
 *
 * @category Input
 */
export interface BindingLabelOptions {
    /** Mac labels (⌘ ⌥ ⇧ ⌃, no +); default: whether this is a Mac, see {@link isMacPlatform} */
    mac?: boolean,
}

/**
 * The modifiers' part of a label, e.g. `'Ctrl+Shift+'`, or `'⇧⌘'` on a Mac.
 *
 * @category Input
 */
export function modifierLabel(modifiers: KeyModifiers | undefined, options: BindingLabelOptions = {}): string {
    const m = modifiers ?? {};
    const mac = options.mac ?? isMacPlatform();
    const ctrl = m.ctrl || (m.mod && !mac);
    const meta = m.meta || (m.mod && mac);

    if (mac) return [ctrl && '⌃', m.alt && '⌥', m.shift && '⇧', meta && '⌘'].filter(Boolean).join('');

    return [ctrl && 'Ctrl', m.alt && 'Alt', m.shift && 'Shift', meta && 'Meta'].filter(Boolean).map((x) => `${x}+`).join('');
}

/**
 * A readable name for a binding, e.g. for "Press Space to jump" prompts and lists of shortcuts.
 * Pass `keyLabels` (from {@link InputManager.loadKeyboardLayout}) to name keys as printed on the
 * player's keyboard.
 *
 * @category Input
 */
export function bindingLabel(binding: Binding, keyLabels?: ReadonlyMap<string, string>, options: BindingLabelOptions = {}): string {
    const mods = modifierLabel(modifiersOfBinding(binding), options);

    switch (binding.type) {
        case 'key': {
            const name = keyLabels?.get(binding.code)?.toUpperCase()
                ?? KEY_NAMES[binding.code]
                ?? binding.code.replace(/^Key|^Digit/, '').replace(/^Numpad(.+)/, 'Numpad $1');

            return mods + name;
        }
        case 'mouse': return `${mods}Mouse ${capitalize(binding.button)}`;
        case 'wheel': return `${mods}Wheel ${capitalize(binding.direction)}`;
        case 'pad': return `Gamepad ${binding.button}`;
        case 'padAxis': return AXIS_NAMES[binding.axis][binding.direction > 0 ? 1 : 0];
        case 'gesture': return capitalize(binding.gesture.replace(/([A-Z])/g, ' $1').toLowerCase());
        case 'xr': return `${capitalize(binding.hand)} ${capitalize(binding.button)}`;
        case 'xrAxis': return `${capitalize(binding.hand)} ${AXIS_NAMES[binding.axis][binding.direction > 0 ? 1 : 0]}`;
        case 'motion': return mods + (binding.button ? `${capitalize(binding.button)} Drag` : 'Mouse Move');
        case 'scroll': return mods + (binding.device === 'trackpad' ? 'Two-Finger Scroll' : binding.device === 'mouse' ? 'Mouse Wheel' : 'Scroll');
        case 'pinch': return 'Pinch';
        case 'touchDrag': return binding.fingers === 1 ? 'One-Finger Drag' : 'Two-Finger Drag';
    }
}
