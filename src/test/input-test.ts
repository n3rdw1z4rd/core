import { bindingLabel, gesture, key, mouse, pad, padAxis, wheel, xr, xrAxis } from '../input/bindings';
import { GestureRecognizer } from '../input/gestures';
import { Input } from '../input/input';
import { InputActionMap, type InputActionMapOptions } from '../input/input-action-map';
import { assert, type TestSuite } from './assert';

// dispatches a plain Event carrying the given properties (Node has no KeyboardEvent / PointerEvent);
// pointer events are from the primary pointer unless isPrimary says otherwise
const fire = (target: EventTarget, type: string, props: object = {}): Event => {
    const event = new Event(type, { cancelable: true });
    const all = type.startsWith('pointer') ? { isPrimary: true, ...props } : props;

    for (const [key, value] of Object.entries(all)) Object.defineProperty(event, key, { value }); // timeStamp is a getter
    target.dispatchEvent(event);

    return event;
};

// Node has no window: Input reads keys from this one
const g = globalThis as { window?: unknown };
if (!g.window) g.window = Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600, performance: globalThis.performance });

const setup = (options: InputActionMapOptions = {}) => {
    Input.instance.dispose(); // a fresh Input per test

    const keyboard = window as EventTarget;
    const canvas = new EventTarget();
    Input.instance.target = canvas;

    const input = new InputActionMap(options);

    const down = (code: string, props: object = {}) => fire(keyboard, 'keydown', { code, ...props });
    const up = (code: string) => fire(keyboard, 'keyup', { code });

    return { input, keyboard, canvas, down, up };
};

export const inputTests: TestSuite = {
    'Input: key and button events, _pressed / _clicked within inputThreshold'() {
        const { keyboard, canvas } = setup();
        const input = Input.instance;
        const events: string[] = [];

        for (const name of ['key_down', 'keyw_down', 'keyw_up', 'keyw_pressed', 'key_repeat', 'button0_down', 'button0_up', 'button0_clicked']) {
            input.on(name, () => events.push(name));
        }

        fire(keyboard, 'keydown', { code: 'KeyW', timeStamp: 0 });
        fire(keyboard, 'keydown', { code: 'KeyW', timeStamp: 30, repeat: true });
        assert.ok(input.isKeyDown('KeyW'));
        fire(keyboard, 'keyup', { code: 'KeyW', timeStamp: 100 });
        fire(keyboard, 'keydown', { code: 'KeyW', timeStamp: 1000 });
        fire(keyboard, 'keyup', { code: 'KeyW', timeStamp: 1500 }); // held too long for _pressed
        assert.deepEqual(events.splice(0), ['key_down', 'keyw_down', 'key_repeat', 'keyw_up', 'keyw_pressed', 'key_down', 'keyw_down', 'keyw_up']);

        fire(canvas, 'pointerdown', { pointerType: 'mouse', button: 0, buttons: 1, timeStamp: 2000 });
        assert.ok(input.isButtonDown(0));
        fire(canvas, 'pointerup', { pointerType: 'mouse', button: 0, buttons: 0, timeStamp: 2050 });
        assert.deepEqual(events, ['button0_down', 'button0_up', 'button0_clicked']);
    },

    'Input: positions on the target, pointerDelta, drags (no click after one), chorded buttons'() {
        const { canvas } = setup();
        const input = Input.instance;
        const events: string[] = [];

        Object.assign(canvas, { getBoundingClientRect: () => ({ left: 100, top: 50, width: 200, height: 100 }) });
        for (const name of ['drag_start', 'drag', 'drag_end', 'button0_clicked', 'button2_down']) input.on(name, () => events.push(name));

        fire(canvas, 'pointerdown', { pointerType: 'mouse', button: 0, buttons: 1, clientX: 150, clientY: 100, timeStamp: 0 });
        assert.deepEqual([input.pointerPosition.x, input.pointerPosition.y], [50, 50]);
        assert.deepEqual([input.pointerPositionNdc.x, input.pointerPositionNdc.y], [-0.5, 0]);

        fire(canvas, 'pointermove', { pointerType: 'mouse', button: -1, buttons: 1, clientX: 153, clientY: 100, movementX: 3, timeStamp: 10 });
        assert.ok(!input.isDragging); // within dragThreshold
        fire(canvas, 'pointermove', { pointerType: 'mouse', button: -1, buttons: 1, clientX: 170, clientY: 100, movementX: 17, timeStamp: 20 });
        assert.ok(input.isDragging);
        assert.equal(input.pointerDelta.x, 17);
        fire(canvas, 'pointermove', { pointerType: 'mouse', button: 2, buttons: 3, clientX: 171, clientY: 100, movementX: 1, timeStamp: 30 });
        assert.ok(input.isButtonDown(2));
        fire(canvas, 'pointermove', { pointerType: 'mouse', button: 2, buttons: 1, clientX: 171, clientY: 100, timeStamp: 40 });
        fire(canvas, 'pointerup', { pointerType: 'mouse', button: 0, buttons: 0, clientX: 171, clientY: 100, timeStamp: 50 });

        assert.deepEqual(events, ['drag_start', 'drag', 'button2_down', 'drag', 'drag', 'drag_end']);
    },

    'Input: touch — every finger reported, only the primary one is button 0; deltas; blur releases'() {
        const { keyboard, canvas } = setup();
        const input = Input.instance;
        const events: string[] = [];

        for (const name of ['touch_down', 'touch_move', 'touch_up', 'button0_down', 'button0_up', 'blur']) input.on(name, () => events.push(name));

        fire(canvas, 'pointerdown', { pointerType: 'touch', pointerId: 1, button: 0, buttons: 1, clientX: 10, clientY: 10 });
        fire(canvas, 'pointerdown', { pointerType: 'touch', pointerId: 2, isPrimary: false, button: 0, buttons: 1, clientX: 90, clientY: 10 });
        fire(canvas, 'pointerup', { pointerType: 'touch', pointerId: 2, isPrimary: false, button: 0, buttons: 0, clientX: 90, clientY: 10 });
        assert.ok(input.isButtonDown(0)); // the second finger lifting doesn't release the first

        fire(canvas, 'pointermove', { pointerType: 'touch', pointerId: 1, button: -1, buttons: 1, clientX: 30, clientY: 15 });
        assert.deepEqual([input.pointerDelta.x, input.pointerDelta.y], [20, 5]); // touch has no movementX

        fire(keyboard, 'blur');
        assert.ok(!input.isButtonDown(0));
        assert.deepEqual(events, ['touch_down', 'button0_down', 'touch_down', 'touch_up', 'touch_move', 'blur']);
    },

    'Input: changing the target moves the listeners; dispose; one context-menu listener'() {
        const { canvas } = setup();
        const input = Input.instance;
        const other = new EventTarget();
        let moves = 0;

        input.on('pointer_move', () => moves++);
        input.target = other;
        fire(canvas, 'pointermove', { pointerType: 'mouse', button: -1 });
        fire(other, 'pointermove', { pointerType: 'mouse', button: -1 });
        assert.equal(moves, 1);

        input.disableContextMenu();
        input.disableContextMenu();
        let menus = 0;
        input.on('contextmenu', () => menus++);
        assert.ok(fire(other, 'contextmenu').defaultPrevented);
        assert.equal(menus, 1);

        input.dispose();
        fire(other, 'pointermove', { pointerType: 'mouse', button: -1 });
        assert.equal(moves, 1);
        assert.ok(Input.instance !== input);
    },

    'InputActionMap: pressed / just pressed / just released follow update() frames'() {
        const { input, down, up } = setup();

        input.actions.add('jump', [key('Space'), pad('A')]);

        down('Space');
        assert.ok(!input.isActionPressed('jump')); // nothing changes until update()

        input.update();
        assert.ok(input.isActionPressed('jump'));
        assert.ok(input.isActionJustPressed('jump'));
        assert.equal(input.getActionStrength('jump'), 1);

        down('Space', { repeat: true }); // key repeat is not a new press
        input.update();
        assert.ok(input.isActionPressed('jump'));
        assert.ok(!input.isActionJustPressed('jump'));

        up('Space');
        input.update();
        assert.ok(!input.isActionPressed('jump'));
        assert.ok(input.isActionJustReleased('jump'));

        input.update();
        assert.ok(!input.isActionJustReleased('jump'));
    },

    'InputActionMap: a press and release between two frames still counts once'() {
        const { input, down, up } = setup();

        input.actions.add('fire', [key('KeyF')]);

        down('KeyF');
        up('KeyF');

        input.update();
        assert.ok(input.isActionJustPressed('fire'));

        input.update();
        assert.ok(input.isActionJustReleased('fire'));
    },

    'InputActionMap: modifiers, defaults, unknown actions, raw key state'() {
        const { input, down, up } = setup();

        input.actions.add('save', [key('KeyS', { ctrl: true })]);
        input.actions.add('back', [key('KeyS')]);

        down('KeyS');
        input.update();
        assert.ok(!input.isActionPressed('save'));
        assert.ok(input.isActionPressed('back'));
        assert.ok(input.isKeyPressed('KeyS'));

        up('KeyS');
        down('ControlLeft');
        down('KeyS');
        input.update();
        assert.ok(input.isActionJustPressed('save'));

        down('Enter');
        input.update();
        assert.ok(input.isActionJustPressed('ui_accept')); // defaults are on

        const warn = console.warn;
        let warnings = 0;
        console.warn = () => { warnings++; };

        try {
            assert.ok(!input.isActionPressed('jmup'));
            assert.ok(!input.isActionPressed('jmup'));
            assert.equal(warnings, 1); // typo warned about, once
        } finally {
            console.warn = warn;
        }

        assert.ok(!new InputActionMap({ defaults: false }).actions.has('ui_accept'));
    },

    'InputActionMap: modifiers held at the press count, even if let go before update()'() {
        const { input, down, up } = setup();
        const events: string[] = [];

        input.actions.add('walk', [key('ArrowRight')], { repeat: { delay: 300, interval: 100 } });
        input.actions.add('stairs', [key('Period', { shift: true })]);
        input.onAction('walk', 'pressed', ({ modifiers: m, repeat }) => events.push(`walk${repeat ? ' repeat' : ''}${m.shift ? ' shift' : ''}${m.ctrl ? ' ctrl' : ''}`));
        input.onAction('walk', 'released', ({ modifiers: m }) => events.push(`release${m.shift ? ' shift' : ''}`));

        // Shift + arrow, all between two frames
        input.update(0);
        down('ShiftLeft');
        input.update(16); // Shift alone: nothing to report
        down('ArrowRight');
        up('ArrowRight');
        up('ShiftLeft');
        input.update(32);
        assert.deepEqual(events.splice(0), ['walk shift']);
        input.update(48);
        assert.deepEqual(events.splice(0), ['release']);

        // the same for a binding that needs Shift
        down('ShiftRight');
        input.update(64);
        down('Period');
        up('Period');
        up('ShiftRight');
        input.update(80);
        assert.ok(input.isActionJustPressed('stairs'));

        // a plain press, then Ctrl comes down while it's held: the press was plain, the repeat sees Ctrl
        down('ArrowRight');
        input.update(100);
        down('ControlLeft');
        input.update(400);
        input.update(500);
        up('ArrowRight');
        up('ControlLeft');
        input.update(516);
        assert.deepEqual(events.splice(0), ['walk', 'walk repeat ctrl', 'walk repeat ctrl', 'release']);

        // Shift + click: keyboard modifiers apply to other devices' presses too
        input.actions.add('look', [key('KeyL')]);
        down('ShiftLeft');
        down('KeyL');
        up('ShiftLeft');
        let shifted = false;
        input.onAction('look', 'pressed', ({ modifiers }) => { shifted = modifiers.shift; });
        input.update(532);
        assert.ok(shifted);
    },

    'InputActionMap: getAxis and getVector (diagonals are not faster)'() {
        const { input, down, up } = setup();

        input.actions.add('left', [key('KeyA')]).add('right', [key('KeyD')]).add('up', [key('KeyW')]).add('down', [key('KeyS')]);

        down('KeyD');
        input.update();
        assert.equal(input.getAxis('left', 'right'), 1);
        assert.deepEqual(input.getVector('left', 'right', 'up', 'down'), { x: 1, y: 0 });

        down('KeyW');
        input.update();
        const v = input.getVector('left', 'right', 'up', 'down');
        assert.ok(Math.abs(Math.hypot(v.x, v.y) - 1) < 1e-9 && v.x > 0 && v.y < 0);

        up('KeyD');
        up('KeyW');
        input.update();
        assert.deepEqual(input.getVector('left', 'right', 'up', 'down'), { x: 0, y: 0 });
    },

    'InputActionMap: mouse buttons (incl. chorded), movement, wheel steps, last device'() {
        const { input, canvas, down } = setup();

        input.actions.add('fire', [mouse('left')]).add('aim', [mouse('right')]).add('zoom_in', [wheel('up')]);

        const devices: string[] = [];
        input.onDeviceChange.subscribe(d => devices.push(d));

        fire(canvas, 'pointerdown', { pointerType: 'mouse', button: 0, buttons: 1, clientX: 10, clientY: 20 });
        fire(canvas, 'pointermove', { pointerType: 'mouse', button: 2, buttons: 3, clientX: 15, clientY: 18, movementX: 5, movementY: -2 }); // right pressed while left held
        fire(canvas, 'pointermove', { pointerType: 'mouse', button: -1, buttons: 3, clientX: 16, clientY: 19, movementX: 1, movementY: 1 });

        const wheelEvent = fire(canvas, 'wheel', { deltaY: -100, deltaX: 0, deltaMode: 0 });

        input.update();
        assert.ok(input.isActionPressed('fire') && input.isActionPressed('aim'));
        assert.ok(input.isActionJustPressed('zoom_in'));
        assert.ok(wheelEvent.defaultPrevented); // wheel is bound: don't scroll the page
        assert.equal(input.pointer.deltaX, 6);
        assert.equal(input.pointer.deltaY, -1);
        assert.equal(input.pointer.wheelY, -100);
        assert.equal(input.pointer.x, 16);
        assert.equal(input.pointer.y, 19);

        input.update();
        assert.ok(!input.isActionPressed('zoom_in')); // a wheel step lasts one frame
        assert.equal(input.pointer.deltaX, 0);

        fire(canvas, 'pointermove', { pointerType: 'mouse', button: 2, buttons: 1, clientX: 16, clientY: 19 }); // right released, left still held
        input.update();
        assert.ok(input.isActionJustReleased('aim') && input.isActionPressed('fire'));

        down('KeyQ');
        assert.deepEqual(devices, ['mouse', 'keyboard']);
    },

    'InputActionMap: onAction callbacks, blur releases held actions, preventDefault only for bound keys'() {
        const { input, keyboard, down } = setup();
        const events: string[] = [];

        input.actions.add('jump', [key('Space')]);

        const unsubscribe = input.onAction('jump', 'pressed', () => events.push('pressed'));
        input.onAction('jump', 'released', () => events.push('released'));

        assert.ok(down('Space').defaultPrevented);
        assert.ok(!down('KeyQ').defaultPrevented);

        input.update();
        fire(keyboard, 'blur'); // window lost focus while Space was held
        input.update();
        assert.ok(!input.isActionPressed('jump'));
        assert.deepEqual(events, ['pressed', 'released']);

        unsubscribe();
        down('Space');
        input.update();
        assert.deepEqual(events, ['pressed', 'released']);
    },

    'InputActionMap: updateOnInput fires onAction as keys go down and up, with no update() calls'() {
        const { input, down, up } = setup({ updateOnInput: true, defaults: false });
        const events: string[] = [];

        input.actions.add('undo', [key('KeyZ', { ctrl: true })]);
        input.actions.add('redo', [key('KeyZ', { ctrl: true, shift: true })]);
        // (the most specific binding on a key wins: Ctrl+Shift+Z is redo alone, not undo too)
        input.onAction('undo', 'pressed', ({ modifiers }) => events.push(modifiers.shift ? 'undo (shift held)' : 'undo'));
        input.onAction('redo', 'pressed', () => events.push('redo'));

        // the same shortcut twice in a row: both fire (each release is taken in, too)
        down('ControlLeft', { ctrlKey: true });
        down('KeyZ', { ctrlKey: true });
        up('KeyZ');
        down('KeyZ', { ctrlKey: true });
        up('KeyZ');
        down('ShiftLeft', { ctrlKey: true, shiftKey: true });
        down('KeyZ', { ctrlKey: true, shiftKey: true });
        up('KeyZ');
        up('ShiftLeft');
        up('ControlLeft');

        assert.deepEqual(events, ['undo', 'undo', 'redo']);

        // without it, nothing fires until update()
        const plain = setup({ defaults: false });
        let fired = 0;
        plain.input.actions.add('undo', [key('KeyZ', { ctrl: true })]);
        plain.input.onAction('undo', 'pressed', () => fired++);
        plain.down('ControlLeft', { ctrlKey: true });
        plain.down('KeyZ', { ctrlKey: true });
        assert.equal(fired, 0);
        plain.input.update();
        assert.equal(fired, 1);
    },

    async 'InputActionMap: captureBinding for rebinding menus'() {
        const { input, canvas, down } = setup();

        input.actions.add('jump', [key('Space')]);

        const captured = input.captureBinding();
        down('Space');
        assert.deepEqual(await captured, key('Space'));

        input.update();
        assert.ok(!input.isActionPressed('jump')); // the captured press doesn't trigger the action

        const cancelled = input.captureBinding();
        down('Escape');
        assert.equal(await cancelled, null);

        const mouseOnly = input.captureBinding({ types: ['mouse'] });
        down('KeyX'); // ignored
        fire(canvas, 'pointerdown', { pointerType: 'mouse', button: 2, buttons: 2 });
        assert.deepEqual(await mouseOnly, mouse('right'));
    },

    async 'InputActionMap: gamepads (buttons, analog, sticks, per-device queries, connect / disconnect, capture)'() {
        const { input, down } = setup();

        const fakePad = (index: number) => ({
            index, id: `Pad ${index}`, mapping: 'standard', connected: true,
            buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
            axes: [0, 0, 0, 0],
        });

        const pads: (ReturnType<typeof fakePad> | null)[] = [fakePad(0), null, fakePad(2)];
        const nav = globalThis.navigator as any;
        const original = Object.getOwnPropertyDescriptor(nav, 'getGamepads');

        Object.defineProperty(nav, 'getGamepads', { value: () => pads, configurable: true });

        try {
            const connected: number[] = [];
            const disconnected: number[] = [];

            input.onGamepadConnected.subscribe(p => connected.push(p.device));
            input.onGamepadDisconnected.subscribe(p => disconnected.push(p.device));

            input.actions.add('jump', [key('Space'), pad('A')]);
            input.actions.add('accelerate', [pad('RT')]);
            input.actions.add('left', [padAxis('leftX', -1)]).add('right', [padAxis('leftX', 1)]);
            input.actions.add('up', [padAxis('leftY', -1)]).add('down', [padAxis('leftY', 1)]);

            input.update();
            assert.deepEqual(connected, [1, 3]); // device = gamepad index + 1
            assert.deepEqual(input.gamepads.map(p => p.device), [1, 3]);

            // player 2 (pad index 2 -> device 3) jumps
            pads[2]!.buttons[0] = { pressed: true, value: 1 };
            input.update();
            assert.ok(input.isActionJustPressed('jump'));
            assert.ok(input.isActionJustPressed('jump', { device: 3 }));
            assert.ok(!input.isActionPressed('jump', { device: 1 }));
            assert.ok(!input.isActionPressed('jump', { device: 0 }));
            assert.equal(input.lastDevice, 'gamepad');

            // analog trigger: strength rescaled past the deadzone (0.2)
            pads[0]!.buttons[7] = { pressed: true, value: 0.6 };
            input.update();
            assert.ok(Math.abs(input.getActionStrength('accelerate') - 0.5) < 1e-9);
            assert.equal(input.getActionRawStrength('accelerate', { device: 1 }), 0.6);

            // stick: small drift ignored, full tilt diagonal clamped to length 1
            pads[0]!.axes = [0.1, -0.05, 0, 0];
            input.update();
            assert.deepEqual(input.getVector('left', 'right', 'up', 'down'), { x: 0, y: 0 });

            pads[0]!.axes = [1, -1, 0, 0];
            input.update();
            const v = input.getVector('left', 'right', 'up', 'down');
            assert.ok(Math.abs(Math.hypot(v.x, v.y) - 1) < 1e-9 && v.x > 0 && v.y < 0);

            // keyboard on device 0 still works alongside
            down('Space');
            input.update();
            assert.ok(input.isActionPressed('jump', { device: 0 }));

            // capture a stick direction
            pads[0]!.axes = [0, 0, 0, 0];
            input.update();
            const captured = input.captureBinding();
            pads[0]!.axes = [0, 0, -0.9, 0];
            input.update();
            assert.deepEqual(await captured, padAxis('rightX', -1));

            // player 2 unplugs while holding A: released, and reported
            const released: string[] = [];
            input.onAction('jump', 'released', () => released.push('jump'), { device: 3 });

            pads[2] = null;
            input.update();
            assert.deepEqual(disconnected, [3]);
            assert.deepEqual(released, ['jump']);
            assert.deepEqual(input.gamepads.map(p => p.device), [1]);
        } finally {
            if (original) Object.defineProperty(nav, 'getGamepads', original);
            else delete nav.getGamepads;
        }
    },

    'InputActionMap: auto-repeat for held actions (delay, interval, no catch-up burst)'() {
        const { input, down, up } = setup();
        const presses: [number, boolean][] = [];

        input.actions.add('walk', [key('ArrowRight')], { repeat: { delay: 300, interval: 100 } });
        input.actions.add('jump', [key('Space')]);
        input.onAction('walk', 'pressed', ({ repeat }) => presses.push([t, repeat]));

        let t = 0;
        const frame = (time: number) => { t = time; input.update(time); };

        down('ArrowRight');
        down('Space');
        frame(0);
        assert.ok(input.isActionJustPressed('walk') && !input.isActionRepeated('walk'));

        frame(200);
        assert.ok(!input.isActionJustPressed('walk')); // still inside the delay
        frame(300);
        assert.ok(input.isActionJustPressed('walk') && input.isActionRepeated('walk'));
        frame(350);
        frame(400);
        frame(1000); // a stall: one repeat, not six
        frame(1016);
        frame(1100);
        assert.ok(!input.isActionJustPressed('jump')); // no repeat unless the action asks for it

        up('ArrowRight');
        frame(1200);
        assert.deepEqual(presses, [[0, false], [300, true], [400, true], [1000, true], [1100, true]]);

        // ui_* directions repeat by default
        down('ArrowUp');
        frame(2000);
        frame(2000 + 400);
        assert.ok(input.isActionRepeated('ui_up'));
    },

    'GestureRecognizer: tap, double tap, long press, swipes'() {
        const g = new GestureRecognizer();

        g.down(1, 100, 100, 0);
        g.up(1, 103, 102, 120);
        assert.deepEqual(g.update(130).events, [{ gesture: 'tap', x: 103, y: 102 }]); // where it lifted

        g.down(1, 105, 100, 300); // second tap 180ms later, nearby
        g.up(1, 105, 100, 380);
        assert.deepEqual(g.update(390).gestures, ['tap', 'doubleTap']);

        g.down(1, 105, 100, 500); // third tap: a plain tap again
        g.up(1, 105, 100, 560);
        assert.deepEqual(g.update(570).gestures, ['tap']);

        g.down(1, 0, 0, 1000);
        assert.deepEqual(g.update(1400).gestures, []);
        assert.deepEqual(g.update(1520).events, [{ gesture: 'longPress', x: 0, y: 0 }]); // fires once, while held
        assert.deepEqual(g.update(1700).gestures, []);
        g.up(1, 0, 0, 1800);
        assert.deepEqual(g.update(1810).gestures, []); // no tap after a long press

        for (const [dx, dy, expected] of [[120, 10, 'swipeRight'], [-80, 0, 'swipeLeft'], [5, -90, 'swipeUp'], [0, 60, 'swipeDown']] as const) {
            g.down(2, 200, 200, 2000);
            g.move(2, 200 + dx / 2, 200 + dy / 2);
            g.up(2, 200 + dx, 200 + dy, 2200);
            assert.deepEqual(g.update(2210).events, [{ gesture: expected, x: 200, y: 200 }]); // where it started
        }

        g.down(3, 0, 0, 3000); // too slow for a swipe, moved too far for a tap
        g.up(3, 300, 0, 3900);
        assert.deepEqual(g.update(3910).gestures, []);
    },

    'GestureRecognizer: two-finger pinch, pan and rotate; two fingers are not taps'() {
        const g = new GestureRecognizer();

        g.down(1, 100, 100, 0);
        g.down(2, 200, 100, 10);
        assert.equal(g.update(20).pinch, 1); // first frame with two fingers only sets the baseline

        g.move(1, 50, 100);
        g.move(2, 250, 100); // distance 100 -> 200
        let frame = g.update(40);
        assert.equal(frame.pinch, 2);
        assert.deepEqual(frame.gestures, ['pinchOut']);

        g.move(1, 60, 110);
        g.move(2, 260, 110); // both down by 10, right by 10
        frame = g.update(60);
        assert.equal(frame.pinch, 1);
        assert.deepEqual(frame.pan, { x: 10, y: 10 });
        assert.deepEqual(frame.gestures, []);

        g.move(1, 160, 10);
        g.move(2, 160, 210); // rotated a quarter turn clockwise (on screen) around the same center
        frame = g.update(80);
        assert.ok(Math.abs(frame.rotate - Math.PI / 2) < 1e-9);

        g.up(1, 160, 10, 100);
        g.up(2, 160, 210, 100);
        assert.deepEqual(g.update(110).gestures, []); // not taps
        assert.equal(g.touches.length, 0);
    },

    'InputActionMap: touch feeds gestures into actions, not the mouse'() {
        const { input, canvas } = setup();

        input.actions.add('select', [gesture('tap')]).add('zoom_in', [gesture('pinchOut')]).add('fire', [mouse('left')]);

        fire(canvas, 'pointerdown', { pointerType: 'touch', pointerId: 7, button: 0, buttons: 1, clientX: 30, clientY: 40 });
        assert.deepEqual(input.touches.map(t => [t.id, t.x, t.y]), [[7, 30, 40]]);
        assert.equal(input.lastDevice, 'touch');

        fire(canvas, 'pointerup', { pointerType: 'touch', pointerId: 7, button: 0, buttons: 0, clientX: 31, clientY: 40 });

        input.update();
        assert.ok(input.isActionJustPressed('select'));
        assert.ok(!input.isActionPressed('fire'));
        assert.deepEqual(input.gestures.events, [{ gesture: 'tap', x: 31, y: 40 }]); // where the tap was

        input.update();
        assert.ok(!input.isActionPressed('select')); // gestures are one-frame presses

        fire(canvas, 'pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 100, clientY: 100 });
        fire(canvas, 'pointerdown', { pointerType: 'touch', pointerId: 2, isPrimary: false, clientX: 200, clientY: 100 });
        input.update();

        fire(canvas, 'pointermove', { pointerType: 'touch', pointerId: 2, isPrimary: false, clientX: 300, clientY: 100 });
        input.update();
        assert.equal(input.gestures.pinch, 2);
        assert.ok(input.isActionJustPressed('zoom_in'));

        fire(canvas, 'pointercancel', { pointerType: 'touch', pointerId: 1 });
        fire(canvas, 'pointercancel', { pointerType: 'touch', pointerId: 2, isPrimary: false });
        input.update();
        assert.equal(input.touches.length, 0);
        assert.equal(input.gestures.pinch, 1);
    },

    async 'InputActionMap: VR controllers (buttons, thumbsticks, controller loss, session end, capture)'() {
        const { input } = setup();

        const controller = (handedness: string) => ({
            handedness,
            gamepad: { buttons: Array.from({ length: 6 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] },
        });

        const left = controller('left');
        const right = controller('right');
        const session = Object.assign(new EventTarget(), { inputSources: [left, right] as ReturnType<typeof controller>[] });

        input.actions.add('fire', [mouse('left'), xr('right', 'trigger')]);
        input.actions.add('jump', [xr('right', 'primary')]);
        input.actions.add('move_left', [xrAxis('left', 'thumbX', -1)]).add('move_right', [xrAxis('left', 'thumbX', 1)]);
        input.actions.add('move_forward', [xrAxis('left', 'thumbY', -1)]).add('move_back', [xrAxis('left', 'thumbY', 1)]);

        input.attachXR(session);

        right.gamepad.buttons[0] = { pressed: true, value: 0.9 }; // trigger
        right.gamepad.buttons[4] = { pressed: true, value: 1 };   // A
        left.gamepad.axes = [0, 0, 0, -1];                        // left thumbstick pushed forward
        input.update();

        assert.ok(input.isActionJustPressed('fire'));
        assert.ok(input.isActionPressed('jump', { device: 0 })); // VR is device 0, with keyboard and mouse
        assert.deepEqual(input.getVector('move_left', 'move_right', 'move_forward', 'move_back'), { x: 0, y: -1 });
        assert.equal(input.lastDevice, 'xr');

        // the right controller disappears (switched off / hand tracking): its buttons release
        session.inputSources = [left];
        input.update();
        assert.ok(input.isActionJustReleased('fire'));
        assert.ok(input.isActionPressed('move_forward'));

        // capture a VR button for rebinding
        const captured = input.captureBinding();
        left.gamepad.buttons[1] = { pressed: true, value: 1 }; // left squeeze
        input.update();
        assert.deepEqual(await captured, xr('left', 'squeeze'));

        // session ends: everything from the controllers is released, polling stops
        session.dispatchEvent(new Event('end'));
        assert.equal(input.xrSession, undefined);
        input.update();
        assert.ok(input.isActionJustReleased('move_forward'));
    },

    'ActionMap: bind / unbind / findBinding / JSON round trip; labels'() {
        const { input } = setup();
        const actions = input.actions;

        actions.add('jump', [key('Space')], { deadzone: 0.3 });
        actions.add('walk', [key('KeyD')], { repeat: true });
        assert.deepEqual(actions.get('walk')!.repeat, { delay: 400, interval: 100 });
        actions.add('walk', [key('ArrowRight')]); // replacing bindings keeps the repeat
        assert.deepEqual(actions.get('walk')!.repeat, { delay: 400, interval: 100 });
        actions.add('walk', [key('ArrowRight')], { repeat: { interval: 50 } });
        assert.deepEqual(actions.get('walk')!.repeat, { delay: 400, interval: 50 });
        actions.bind('jump', pad('A')).bind('jump', pad('A'));
        assert.equal(actions.get('jump')!.bindings.length, 2);

        actions.unbind('jump', key('Space'));
        assert.deepEqual(actions.get('jump')!.bindings, [pad('A')]);
        assert.deepEqual(actions.findBinding(pad('A')), ['ui_accept', 'jump']);

        const saved = JSON.parse(JSON.stringify(actions.toJSON()));
        actions.clear().load(saved);
        assert.equal(actions.get('jump')!.deadzone, 0.3);
        assert.equal(actions.get('jump')!.repeat, undefined);
        assert.deepEqual(actions.get('walk')!.repeat, { delay: 400, interval: 50 });
        assert.deepEqual(actions.get('jump')!.bindings, [pad('A')]);

        assert.equal(bindingLabel(key('KeyW')), 'W');
        assert.equal(bindingLabel(key('KeyW'), new Map([['KeyW', 'z']])), 'Z'); // AZERTY layout
        // (labels follow the platform unless told: Ctrl+S elsewhere, ⌃S on a Mac)
        assert.equal(bindingLabel(key('KeyS', { ctrl: true }), undefined, { mac: false }), 'Ctrl+S');
        assert.equal(bindingLabel(key('KeyS', { ctrl: true }), undefined, { mac: true }), '⌃S');
        assert.equal(bindingLabel(padAxis('leftX', -1)), 'Left Stick Left');
        assert.equal(bindingLabel(mouse('right')), 'Mouse Right');
    },

    'InputActionMap: dispose removes listeners'() {
        const { input, down } = setup();

        input.actions.add('jump', [key('Space')]);
        input.dispose();

        down('Space');
        input.update();
        assert.ok(!input.isActionPressed('jump'));
    },
};
