import { bindingLabel, bindingsEqual, key, motion, mouse, pinch, scroll, shortcut, touchDrag, wheel } from '../input/bindings';
import { Keymap } from '../input/keymap';
import { Input } from '../input/input';
import { InputManager, type InputManagerOptions } from '../input/input-manager';
import { WheelClassifier, classifyWheel } from '../input/wheel';
import { DEFAULT_NAVIGATION, ViewNavigation, navigationBindings, navigationSettings } from '../input/navigation';
import { Signal } from '../signal';
import { assert, type TestSuite } from './assert';

// a plain Event carrying the given properties (Node has no KeyboardEvent / PointerEvent / WheelEvent)
const fire = (target: EventTarget, type: string, props: object = {}): Event => {
    const event = new Event(type, { cancelable: true });
    const all = type.startsWith('pointer') ? { isPrimary: true, pointerType: 'mouse', ...props } : props;

    for (const [k, value] of Object.entries(all)) Object.defineProperty(event, k, { value });
    target.dispatchEvent(event);

    return event;
};

const g = globalThis as { window?: unknown };
if (!g.window) g.window = Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600, performance: globalThis.performance });

/** a stand-in for an element inside the canvas: contains() the targets given */
const area = (...inside: object[]) => Object.assign(new EventTarget(), { contains: (n: unknown) => inside.includes(n as object) });

const setup = (options: InputManagerOptions = {}) => {
    Input.instance.dispose();

    const canvas = new EventTarget();
    Input.instance.target = canvas;

    const input = new InputManager({ defaults: false, mac: false, ...options });

    const down = (code: string, props: object = {}) => fire(window as EventTarget, 'keydown', { code, ...props });
    const up = (code: string) => fire(window as EventTarget, 'keyup', { code });
    /** a pointer event on the canvas, as if over `target` */
    const pointer = (type: string, props: object = {}, target?: object) => fire(canvas, type, target ? { target, ...props } : props);
    const wheelEvent = (props: object) => fire(canvas, 'wheel', { deltaX: 0, deltaY: 0, deltaMode: 0, timeStamp: performance.now(), ...props });

    return { input, canvas, down, up, pointer, wheelEvent };
};

export const inputManagerTests: TestSuite = {
    'InputManager: the most specific binding wins; false must not be held; mod follows the platform'() {
        const { input, down, up } = setup();

        input.actions.add('erase', [key('KeyZ')]);
        input.actions.add('undo', [key('KeyZ', { mod: true })]);
        input.actions.add('walk', [key('KeyW')]);
        input.actions.add('plain_q', [key('KeyQ', { shift: false })]);

        down('KeyZ');
        input.update();
        assert.ok(input.isActionPressed('erase') && !input.isActionPressed('undo'));
        up('KeyZ');
        input.update();

        down('ControlLeft');
        down('KeyZ');
        input.update();
        assert.ok(input.isActionJustPressed('undo'), 'Ctrl+Z is undo');
        assert.ok(!input.isActionPressed('erase'), 'and hides plain Z');
        up('KeyZ');
        up('ControlLeft');
        input.update();

        // nothing more specific on W: Shift + W still walks
        down('ShiftLeft');
        down('KeyW');
        down('KeyQ');
        input.update();
        assert.ok(input.isActionPressed('walk'));
        assert.ok(!input.isActionPressed('plain_q'), 'shift: false refuses Shift');
        up('KeyW'); up('KeyQ'); up('ShiftLeft');
        input.update();

        // on a Mac, mod is Command
        const mac = setup({ mac: true });
        mac.input.actions.add('undo', [key('KeyZ', { mod: true })]);
        mac.down('ControlLeft');
        mac.down('KeyZ');
        mac.input.update();
        assert.ok(!mac.input.isActionPressed('undo'));
        mac.up('KeyZ'); mac.up('ControlLeft');
        mac.down('MetaLeft');
        mac.down('KeyZ');
        mac.input.update();
        assert.ok(mac.input.isActionJustPressed('undo'));
    },

    'InputManager: contexts take input in order; a press goes to the first that binds it; exclusive stops the rest'() {
        const { input, down, up } = setup();
        const game = input.addContext('game');
        const menu = input.addContext('menu', { exclusive: true });
        menu.enabled = false;

        game.actions.add('jump', [key('Space')]).add('walk', [key('KeyW')]);
        input.actions.add('jump', [key('Space')]); // main, added first: games come before it only by being pushed or areas
        menu.actions.add('accept', [key('Space')]);

        down('Space');
        input.update();
        assert.ok(input.isActionPressed('jump') && !game.isActionPressed('jump'), 'main was added first, so it gets Space');
        up('Space');
        input.update();

        game.push();
        down('Space');
        down('KeyW');
        input.update();
        assert.ok(game.isActionPressed('jump') && !input.isActionPressed('jump'), 'pushed, the game is on top');
        up('Space');
        input.update();

        // the menu opens over the game: the game's held W releases, and Space is the menu's
        menu.enabled = true;
        menu.push();
        input.update();
        assert.ok(game.isActionJustReleased('walk'));
        assert.deepEqual(input.activeContexts.map((c) => c.name), ['menu']);
        down('Space');
        input.update();
        assert.ok(menu.isActionJustPressed('accept') && !game.isActionPressed('jump'));
        up('Space');

        // closed again: W is still held, and the game has it back
        menu.pop();
        input.update();
        assert.ok(game.isActionJustPressed('walk'));
        up('KeyW');
        input.update();
    },

    'InputManager: an area context gets input while the pointer is over it, and keeps a drag that started there'() {
        const { input, pointer } = setup();
        const leftChild = {}, rightChild = {};
        const left = input.addContext('left', { element: area(leftChild) });
        const right = input.addContext('right', { element: area(rightChild) });
        const moves: string[] = [];

        left.actions.add('orbit', [motion('middle')]).add('pan', [motion('middle', { shift: true })]);
        right.actions.add('orbit', [motion('middle')]);
        left.onAction('orbit', 'moved', (e) => moves.push(`left ${e.delta.x},${e.delta.y}`));
        left.onAction('pan', 'moved', (e) => moves.push(`left pan ${e.delta.x}`));
        right.onAction('orbit', 'moved', (e) => moves.push(`right ${e.delta.x}`));

        pointer('pointermove', { movementX: 1, movementY: 0, clientX: 10, clientY: 10 }, leftChild);
        input.update();
        assert.ok(left.active && !right.active);
        assert.deepEqual(moves.splice(0), []); // no button: no orbit

        pointer('pointerdown', { button: 1, buttons: 4, clientX: 10, clientY: 10 }, leftChild);
        pointer('pointermove', { movementX: 5, movementY: 2, clientX: 15, clientY: 12, buttons: 4 }, leftChild);
        input.update();
        assert.deepEqual(moves.splice(0), ['left 5,2']);

        // dragged over the right view: still the left one's drag
        pointer('pointermove', { movementX: 300, movementY: 0, clientX: 315, clientY: 12, buttons: 4 }, rightChild);
        input.update();
        assert.deepEqual(moves.splice(0), ['left 300,0']);
        pointer('pointerup', { button: 1, buttons: 0 }, rightChild);
        input.update();

        // now over the right one
        pointer('pointermove', { movementX: 1, movementY: 0 }, rightChild);
        input.update();
        pointer('pointerdown', { button: 1, buttons: 4 }, rightChild);
        pointer('pointermove', { movementX: 3, movementY: 0, buttons: 4 }, rightChild);
        input.update();
        assert.deepEqual(moves.splice(0), ['right 3']);
        pointer('pointerup', { button: 1, buttons: 0 }, rightChild);
        input.update();

        // Shift at the press makes it a pan for the whole drag, even once Shift is let go
        const shift = (on: boolean) => fire(window as EventTarget, on ? 'keydown' : 'keyup', { code: 'ShiftLeft' });
        pointer('pointermove', { movementX: 0, movementY: 0 }, leftChild);
        shift(true);
        pointer('pointerdown', { button: 1, buttons: 4 }, leftChild);
        input.update();
        shift(false);
        pointer('pointermove', { movementX: 4, movementY: 0, buttons: 4 }, leftChild);
        input.update();
        assert.deepEqual(moves.splice(0), ['left pan 4']);
        pointer('pointerup', { button: 1, buttons: 0 }, leftChild);
        input.update();
    },

    'InputManager: scrolling is told apart as a mouse or a trackpad; a trackpad pinch is a pinch'() {
        const { input, wheelEvent, canvas } = setup();
        const view = input.addContext('view', { element: canvas });
        const devices: string[] = [];
        input.onScrollDeviceChange.subscribe((d) => devices.push(d));

        view.actions
            .add('orbit', [scroll('trackpad')])
            .add('pan', [scroll('trackpad', { shift: true })])
            .add('zoom', [scroll('mouse', undefined, -1), pinch()]);

        // a mouse notch
        wheelEvent({ deltaY: 100, wheelDeltaY: -120, target: canvas });
        input.update();
        assert.deepEqual(view.getActionDelta('zoom'), { x: 0, y: -100 });
        assert.deepEqual(view.getActionDelta('orbit'), { x: 0, y: 0 });
        assert.equal(input.scrollDevice, 'mouse');

        // two fingers (a new gesture, after a pause)
        wheelEvent({ deltaX: 3, deltaY: 4, wheelDeltaY: -12, timeStamp: performance.now() + 1000, target: canvas });
        input.update();
        assert.deepEqual(view.getActionDelta('orbit'), { x: 3, y: 4 });
        assert.deepEqual(view.getActionDelta('zoom'), { x: 0, y: 0 });
        assert.deepEqual(devices, ['trackpad']);

        // Shift + two fingers pans, and the plain binding is hidden
        wheelEvent({ deltaX: 0, deltaY: 6, wheelDeltaY: -18, shiftKey: true, target: canvas });
        input.update();
        assert.deepEqual(view.getActionDelta('pan'), { x: 0, y: 6 });
        assert.deepEqual(view.getActionDelta('orbit'), { x: 0, y: 0 });

        // a pinch: Chrome's ctrl + wheel with a fraction, and Safari's gesture events
        wheelEvent({ deltaY: -2.5, ctrlKey: true, target: canvas });
        input.update();
        assert.ok(Math.abs(view.getActionScale('zoom') - Math.exp(0.025)) < 1e-9);
        assert.deepEqual(view.getActionDelta('orbit'), { x: 0, y: 0 });

        fire(canvas, 'gesturestart', { scale: 1 });
        fire(canvas, 'gesturechange', { scale: 1.5 });
        fire(canvas, 'gesturechange', { scale: 3 });
        input.update();
        assert.ok(Math.abs(view.getActionScale('zoom') - 3) < 1e-9);

        // the setting overrides the guess
        input.wheelMode = 'mouse';
        wheelEvent({ deltaX: 3, deltaY: 4, wheelDeltaY: -12, target: canvas });
        input.update();
        assert.deepEqual(view.getActionDelta('zoom'), { x: -3, y: -4 });
    },

    'InputManager: one-finger touch drags; updateOnInput fires moved as it happens'() {
        const { input, pointer, canvas } = setup({ updateOnInput: true });
        const moves: number[] = [];
        input.actions.add('orbit', [touchDrag(1)]);
        input.onAction('orbit', 'moved', (e) => moves.push(e.delta.x));

        pointer('pointerdown', { pointerType: 'touch', pointerId: 7, clientX: 10, clientY: 10, button: 0, buttons: 1 }, canvas);
        pointer('pointermove', { pointerType: 'touch', pointerId: 7, clientX: 14, clientY: 10, buttons: 1 }, canvas);
        pointer('pointermove', { pointerType: 'touch', pointerId: 7, clientX: 20, clientY: 10, buttons: 1 }, canvas);
        assert.deepEqual(moves, [4, 6]);
        pointer('pointerup', { pointerType: 'touch', pointerId: 7, clientX: 20, clientY: 10, button: 0, buttons: 0 }, canvas);
    },

    'InputManager: onKey gets typed keys from the top context first, and can keep them'() {
        const { input, down, up } = setup({ updateOnInput: true });
        const tool = input.addContext('tool', { exclusive: true, stacked: true });
        const typed: string[] = [];
        let deleted = 0;
        input.actions.add('delete', [key('KeyX')]);
        input.onAction('delete', 'pressed', () => deleted++);
        tool.onKey((e) => { typed.push(e.code); return true; });

        tool.push();
        input.update();
        down('Digit2'); up('Digit2');
        down('KeyX'); up('KeyX');
        assert.deepEqual(typed, ['Digit2', 'KeyX']);
        assert.equal(deleted, 0);

        tool.pop();
        input.update();
        down('KeyX'); up('KeyX');
        assert.equal(deleted, 1);
        assert.deepEqual(typed, ['Digit2', 'KeyX']);
    },

    async 'InputManager: captureBinding with modifiers'() {
        const { input, down, up, pointer, canvas } = setup();

        let captured = input.captureBinding({ modifiers: true });
        down('ControlLeft');
        down('KeyS');
        assert.deepEqual(await captured, key('KeyS', { ctrl: true }));
        up('KeyS'); up('ControlLeft');

        // a modifier on its own, when it's let go
        captured = input.captureBinding({ modifiers: true });
        down('ShiftLeft');
        up('ShiftLeft');
        assert.deepEqual(await captured, key('ShiftLeft'));

        captured = input.captureBinding({ modifiers: true, types: ['mouse'] });
        down('ShiftLeft');
        pointer('pointerdown', { button: 1, buttons: 4 }, canvas);
        assert.deepEqual(await captured, mouse('middle', { shift: true }));
        up('ShiftLeft');
    },

    'InputManager: mouse and wheel bindings take modifiers'() {
        const { input, down, up, pointer, wheelEvent, canvas } = setup();
        input.actions.add('select', [mouse('left')]).add('add', [mouse('left', { shift: true })]);
        input.actions.add('next', [wheel('down', { ctrl: true })]);

        pointer('pointerdown', { button: 0, buttons: 1 }, canvas);
        input.update();
        assert.ok(input.isActionPressed('select') && !input.isActionPressed('add'));
        pointer('pointerup', { button: 0, buttons: 0 }, canvas);
        input.update();

        down('ShiftLeft');
        pointer('pointerdown', { button: 0, buttons: 1 }, canvas);
        input.update();
        assert.ok(input.isActionPressed('add') && !input.isActionPressed('select'));
        pointer('pointerup', { button: 0, buttons: 0 }, canvas);
        up('ShiftLeft');
        input.update();

        wheelEvent({ deltaY: 100, wheelDeltaY: -120, target: canvas });
        input.update();
        assert.ok(!input.isActionPressed('next'));
        wheelEvent({ deltaY: 100, wheelDeltaY: -120, ctrlKey: true, target: canvas });
        input.update();
        assert.ok(input.isActionJustPressed('next'), 'a Ctrl + mouse wheel notch is scrolling, not a pinch');
    },

    'bindings: labels for the new kinds, Mac labels, modifiers in equality'() {
        assert.equal(bindingLabel(key('KeyZ', { mod: true }), undefined, { mac: false }), 'Ctrl+Z');
        assert.equal(bindingLabel(key('KeyZ', { mod: true, shift: true }), undefined, { mac: true }), '⇧⌘Z');
        assert.equal(bindingLabel(motion('middle', { shift: true }), undefined, { mac: false }), 'Shift+Middle Drag');
        assert.equal(bindingLabel(scroll('trackpad'), undefined, { mac: false }), 'Two-Finger Scroll');
        assert.equal(bindingLabel(scroll('mouse'), undefined, { mac: false }), 'Mouse Wheel');
        assert.equal(bindingLabel(pinch()), 'Pinch');
        assert.equal(bindingLabel(touchDrag(2)), 'Two-Finger Drag');
        assert.equal(bindingLabel(mouse('right', { alt: true }), undefined, { mac: false }), 'Alt+Mouse Right');
        assert.ok(!bindingsEqual(mouse('left'), mouse('left', { shift: true })));
        assert.ok(bindingsEqual(scroll('trackpad', { shift: true }), scroll('trackpad', { shift: true })));
        assert.ok(!bindingsEqual(scroll('trackpad'), scroll('mouse')));
        assert.deepEqual(motion('middle'), { type: 'motion', button: 'middle' }); // no undefined keys in the JSON
    },

    'wheel: a trackpad from a mouse, and one gesture never switches'() {
        assert.ok(!classifyWheel({ deltaX: 0, deltaY: 100, deltaMode: 0, wheelDeltaY: -120 }));
        assert.ok(classifyWheel({ deltaX: 0, deltaY: 4, deltaMode: 0, wheelDeltaY: -12 }));
        assert.ok(!classifyWheel({ deltaX: 0, deltaY: 3, deltaMode: 1 })); // Firefox lines
        assert.ok(classifyWheel({ deltaX: 2, deltaY: 0, deltaMode: 0 }));

        const c = new WheelClassifier();
        assert.equal(c.device({ deltaX: 0, deltaY: 4, deltaMode: 0, timeStamp: 0 }, 'auto'), 'trackpad');
        assert.equal(c.device({ deltaX: 0, deltaY: 120, deltaMode: 0, timeStamp: 50 }, 'auto'), 'trackpad');
        assert.equal(c.device({ deltaX: 0, deltaY: 120, deltaMode: 0, timeStamp: 1000 }, 'auto'), 'mouse');
        assert.equal(c.device({ deltaX: 0, deltaY: 4, deltaMode: 0, timeStamp: 1010 }, 'mouse'), 'mouse');
    },

    'Input: separate instances with their own targets'() {
        Input.instance.dispose();
        const a = new EventTarget(), b = new EventTarget();
        const one = new Input(a), two = new Input(b);
        let wheels = 0;
        one.on('mouse_wheel', () => wheels++);
        fire(b, 'wheel', { deltaY: 1 });
        fire(a, 'wheel', { deltaY: 1 });
        assert.equal(wheels, 1);
        assert.ok(Input.instance !== one && Input.instance !== two);
        one.dispose();
        two.dispose();
    },

    'navigation: settings read back safely; bindings follow the orbit button; a 2D view pans instead'() {
        assert.deepEqual(navigationSettings(null), DEFAULT_NAVIGATION);
        assert.deepEqual(navigationSettings({ device: 'trackpad', orbitSpeed: 99, orbitButton: 'left', invertZoom: true }),
            { ...DEFAULT_NAVIGATION, device: 'trackpad', invertZoom: true });

        const middle = navigationBindings(DEFAULT_NAVIGATION, { look: true });
        assert.deepEqual(middle.orbit[0], motion('middle'));
        assert.deepEqual(middle.look, [motion('right')]);

        const right = navigationBindings({ ...DEFAULT_NAVIGATION, orbitButton: 'right' }, { look: true });
        assert.deepEqual(right.orbit[0], motion('right'));
        assert.ok(right.pan.some((b) => bindingsEqual(b, motion('middle'))), 'the middle button pans');
        assert.deepEqual(right.look, []); // the right button orbits: no looking around

        const flat = navigationBindings(DEFAULT_NAVIGATION, { orbit: false });
        assert.deepEqual(flat.orbit, []);
        assert.ok(flat.pan.some((b) => bindingsEqual(b, motion('middle'))) && flat.pan.some((b) => bindingsEqual(b, scroll('trackpad', undefined, -1))));
    },

    'ViewNavigation: scrolling and drags move the target by the settings, live'() {
        Input.instance.dispose();
        const element = new EventTarget();
        const calls: string[] = [];
        const settings = new Signal({ ...DEFAULT_NAVIGATION });
        let paused = false;
        const nav = new ViewNavigation(element, {
            orbit: (dx, dy) => calls.push(`orbit ${dx},${dy}`),
            pan: (dx, dy) => calls.push(`pan ${dx},${dy}`),
            zoom: (f) => calls.push(`zoom ${f > 1 ? 'in' : 'out'}`),
        }, { settings, paused: () => paused });
        const wheelEvent = (props: object) => fire(element, 'wheel', { deltaX: 0, deltaY: 0, deltaMode: 0, timeStamp: performance.now(), ...props });

        wheelEvent({ deltaY: 100, wheelDeltaY: -120 });
        assert.deepEqual(calls.splice(0), ['zoom out']);

        wheelEvent({ deltaX: 4, deltaY: 2, wheelDeltaY: -6, timeStamp: performance.now() + 1000 });
        assert.deepEqual(calls.splice(0), ['orbit -4,-2']);
        assert.equal(nav.scrollDevice.get(), 'trackpad');

        settings.set({ ...settings.get(), orbitSpeed: 2, invertOrbitY: true });
        wheelEvent({ deltaX: 4, deltaY: 2, wheelDeltaY: -6 });
        assert.deepEqual(calls.splice(0), ['orbit -8,4']);

        // Shift + middle drag pans
        fire(window as EventTarget, 'keydown', { code: 'ShiftLeft' });
        fire(element, 'pointerdown', { isPrimary: true, pointerType: 'mouse', button: 1, buttons: 4, target: element });
        fire(element, 'pointermove', { isPrimary: true, pointerType: 'mouse', movementX: 3, movementY: 1, buttons: 4, target: element });
        fire(element, 'pointerup', { isPrimary: true, pointerType: 'mouse', button: 1, buttons: 0, target: element });
        fire(window as EventTarget, 'keyup', { code: 'ShiftLeft' });
        assert.deepEqual(calls.splice(0), ['pan 3,1']);

        // the mouse setting: two fingers zoom too; paused, nothing moves
        settings.set({ ...settings.get(), device: 'mouse' });
        wheelEvent({ deltaX: 0, deltaY: -6, wheelDeltaY: 18 });
        assert.deepEqual(calls.splice(0), ['zoom in']);
        paused = true;
        wheelEvent({ deltaY: 100, wheelDeltaY: -120 });
        assert.deepEqual(calls.splice(0), []);
        nav.dispose();
    },

    'shortcut: exactly its modifiers; a context with when gets keys only while it says yes; the key event\'s own flags decide the modifiers'() {
        const { input, down, up } = setup({ updateOnInput: true });
        let editing = false;
        const edit = input.addContext('edit', { when: () => editing });
        const fired: string[] = [];
        input.actions.add('undo', [shortcut('KeyZ', { mod: true })]);
        input.actions.add('shade', [shortcut('KeyZ')]);
        edit.actions.add('extrude', [shortcut('KeyE')]);
        for (const [c, name] of [[input.main, 'undo'], [input.main, 'shade'], [edit, 'extrude']] as const) c.onAction(name, 'pressed', () => fired.push(name));

        // Ctrl + Shift + Z is neither (no modifier keys went down: the event's flags say what is held)
        const flags = (f: object) => ({ ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...f });
        down('KeyZ', flags({ ctrlKey: true, shiftKey: true })); up('KeyZ');
        down('KeyZ', flags({ ctrlKey: true })); up('KeyZ');
        down('KeyZ', flags({ altKey: true })); up('KeyZ');
        down('KeyZ', flags({})); up('KeyZ');
        assert.deepEqual(fired.splice(0), ['undo', 'shade']);

        down('KeyE', {}); up('KeyE');
        editing = true;
        down('KeyE', {}); up('KeyE');
        assert.deepEqual(fired.splice(0), ['extrude']);

        // a Ctrl let go while the page wasn't looking doesn't stick
        down('ControlLeft');
        down('KeyZ', flags({})); up('KeyZ');
        assert.deepEqual(fired.splice(0), ['shade']);
        assert.equal(shortcut('KeyS', { mod: true }).modifiers!.mod, true);
        input.dispose();
    },

    'InputManager: only a key bound with the modifiers held is kept from the browser (R leaves Ctrl+R alone)'() {
        const { input, down, up } = setup({ updateOnInput: true });
        input.actions.add('rotate', [shortcut('KeyR')]);
        const off = input.addContext('off', { when: () => false });
        off.actions.add('save', [shortcut('KeyS', { mod: true })]);

        assert.ok(down('KeyR', {}).defaultPrevented, 'R is the app\'s');
        up('KeyR');
        assert.ok(!down('KeyR', { ctrlKey: true }).defaultPrevented, 'Ctrl+R is the browser\'s');
        up('KeyR');
        assert.ok(!down('KeyS', { ctrlKey: true }).defaultPrevented, 'a context that is off keeps nothing');
        up('KeyS');
        input.dispose();
    },

    async 'Keymap: commands with default keys run, show labels, change and capture keys, find clashes, save only changes and load them back'() {
        const { input, down, up } = setup({ updateOnInput: true });
        const edit = input.addContext('edit');
        const uv = input.addContext('uv', { priority: 10 });
        const runs: string[] = [];
        const keys = new Keymap(input, { 'edit.fill': [shortcut('KeyK')], 'gone.command': [shortcut('KeyQ')], broken: 'x', 'edit.extrude': [{ type: 'nope' }] });
        keys.add(input.main, 'undo', 'Undo', [shortcut('KeyZ', { mod: true })], () => runs.push('undo'), { group: 'General', repeat: true });
        keys.add(input.main, 'frame', 'Frame all', [shortcut('Home')], () => runs.push('frame'), { group: 'General' });
        keys.add(edit, 'edit.extrude', 'Extrude', [shortcut('KeyE')], () => runs.push('extrude'), { group: 'Edit mode' });
        keys.add(edit, 'edit.fill', 'Fill', [shortcut('KeyF')], () => runs.push('fill'), { group: 'Edit mode' });
        keys.add(uv, 'uv.frame', 'Frame the UVs', [shortcut('Home')], () => runs.push('uv'), { group: 'UV' });

        assert.deepEqual(keys.groups, ['General', 'Edit mode', 'UV']);
        assert.equal(keys.label('undo'), 'Ctrl+Z');
        assert.equal(keys.label('edit.fill'), 'K'); // the saved key
        assert.deepEqual(keys.bindings('edit.extrude'), []); // a damaged save: no keys rather than a crash
        assert.ok(keys.isChanged('edit.fill'));

        down('KeyK', {}); up('KeyK');
        assert.deepEqual(runs.splice(0), ['fill']);

        // the UV view's Home goes first on purpose: no clash; two commands in one context: a clash
        assert.deepEqual(keys.conflicts('frame', shortcut('Home')), []);
        keys.set('edit.extrude', [shortcut('KeyK')]);
        assert.deepEqual(keys.conflicts('edit.extrude', shortcut('KeyK')).map((c) => c.id), ['edit.fill']);
        keys.reset('edit.fill');
        assert.equal(keys.label('edit.fill'), 'F');

        // capture: the next key, with its modifiers, replaces the first one; Esc cancels
        let changes = 0;
        keys.changed.subscribe(() => changes++);
        const got = keys.capture('edit.extrude', 0);
        down('KeyX', { shiftKey: true }); up('KeyX');
        assert.ok(bindingsEqual((await got)!, shortcut('KeyX', { shift: true })));
        assert.equal(keys.label('edit.extrude'), 'Shift+X');
        const cancelled = keys.capture('edit.extrude');
        down('Escape', {}); up('Escape');
        assert.equal(await cancelled, null);
        assert.deepEqual(keys.bindings('edit.extrude').length, 1);
        assert.ok(changes > 0, 'changed fires');

        // only changes are saved (and a saved command this app doesn't have is kept)
        const json = keys.toJSON();
        assert.deepEqual(Object.keys(json).sort(), ['edit.extrude', 'gone.command']);
        keys.reset();
        assert.equal(keys.label('edit.extrude'), 'E');
        keys.load(json);
        assert.equal(keys.label('edit.extrude'), 'Shift+X');
        keys.remove('edit.extrude', 0);
        assert.equal(keys.label('edit.extrude'), '');
        keys.dispose();
        down('KeyF', {}); up('KeyF');
        assert.deepEqual(runs, []);
        input.dispose();
    },
};
