// The phase 1 components built from the apps' copies (CONSOLIDATION.md candidates 3, 4, 5, 6 and 10-16), in a real DOM.
import { assert, type TestSuite } from '../assert';
import { Signal } from '../../signal';
import { unmount } from '../../smoke-ui';
import { DEFAULT_NAVIGATION, type NavigationSettings } from '../../input/navigation';
import type { ScrollDevice } from '../../input/bindings';
import {
    ActionBar, ActionButton, BottomSheet, ControlsPanel, FullscreenButton, Icon, Menu, Meter, PadButton, PageConsole, promptBox,
    registerIcons, Select, SheetGrip, StatusBar, Stick, toast, touchMode, Tree, Vec3Group, type TreeNode,
} from '../../smoke-ui/components';

const mount = (node: Node): HTMLElement => {
    const host = document.createElement('div');
    host.append(node);
    document.body.append(host);
    return host;
};
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const pointer = (el: Element, type: string, x = 0, y = 0, pointerId = 7) =>
    el.dispatchEvent(new PointerEvent(type, { pointerId, clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: 'touch' }));

export const uiTests: TestSuite = {
    'ControlsPanel: the list follows the device; Orbit with hides for a trackpad; changes and Reset reach the settings'() {
        const settings = new Signal<NavigationSettings>({ ...DEFAULT_NAVIGATION });
        const detected = new Signal<ScrollDevice>('mouse');
        const host = mount(<ControlsPanel settings={settings} detected={detected} look="WASD to fly" keys={[['Tab', 'Edit mode']]} />);
        const rows = () => Object.fromEntries([...host.querySelectorAll('table[aria-label="Moving the view"] tr')].map((tr) => [tr.children[0].textContent, [...tr.querySelectorAll('kbd')].map((k) => k.textContent)]));
        const radio = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('[role=radio]')].find((b) => b.textContent === label)!;
        const orbitWith = () => host.querySelector<HTMLElement>('.smoke-controls-orbit')!;

        assert.ok(!host.textContent!.includes('null') && !host.textContent!.includes('undefined'), 'no null or undefined shown');
        assert.ok(rows()['Orbit'].includes('Two-Finger Scroll') && rows()['Orbit'].includes('Middle Drag'), `auto orbit: ${JSON.stringify(rows())}`);
        assert.ok(host.textContent!.includes('WASD to fly'), 'the fly hint');
        detected.set('trackpad');
        assert.ok(host.textContent!.includes('the last scroll was a trackpad'), 'the auto note');

        radio('Trackpad').click();
        assert.equal(settings.get().device, 'trackpad');
        assert.ok(!rows()['Orbit'].includes('Middle Drag') && rows()['Zoom'].includes('Pinch') && !rows()['Look around'], `trackpad: ${JSON.stringify(rows())}`);
        assert.equal(orbitWith().style.display, 'none');

        radio('Mouse').click();
        assert.deepEqual(rows()['Orbit'], ['Middle Drag']);
        radio('Right button').click();
        assert.equal(settings.get().orbitButton, 'right');
        assert.deepEqual(rows()['Orbit'], ['Right Drag']);
        assert.ok(!rows()['Look around'], 'the right button orbits: no looking around');

        const box = host.querySelector<HTMLInputElement>('input[type=checkbox]')!;
        box.click();
        assert.ok(settings.get().invertZoom, 'the invert box');
        assert.ok(host.textContent!.includes('Edit mode'), 'the keys');

        [...host.querySelectorAll('button')].find((b) => b.textContent === 'Reset to defaults')!.click();
        assert.deepEqual(settings.get(), DEFAULT_NAVIGATION);
        assert.ok(!box.checked, 'reset unticks it');
        unmount(host);
        host.remove();
    },

    'Icon: a path by name, filled media icons, registered icons, and a warning for a typo'() {
        const play = Icon({ name: 'play' });
        assert.equal(play.querySelector('path')!.getAttribute('d'), 'M8 5v14l11-7z');
        assert.ok(play.getAttribute('class')!.includes('smoke-icon-filled'));
        assert.equal(play.getAttribute('aria-hidden'), 'true');

        registerIcons({ box: 'M4 7h16v10H4z' });
        assert.equal(Icon({ name: 'box' }).querySelector('path')!.getAttribute('d'), 'M4 7h16v10H4z');

        const titled = Icon({ name: 'close', title: 'Close' });
        assert.equal(titled.getAttribute('aria-label'), 'Close');

        const warn = console.warn;
        const warned: unknown[] = [];
        console.warn = (...a: unknown[]) => { warned.push(a); };
        try {
            Icon({ name: 'no-such-icon' });
            Icon({ name: 'no-such-icon' });
        } finally { console.warn = warn; }
        assert.equal(warned.length, 1);
    },

    'ActionBar: buttons follow hidden, active, state and a Signal icon; arrows move between them'() {
        const building = new Signal(true);
        const hidden = new Signal(false);
        let clicks = 0;
        const bar = ActionBar({
            label: 'tools',
            children: [
                ActionButton({ label: 'play (space)', icon: Signal.computed(() => (building.get() ? 'play' : 'stop')), active: building, onClick: () => clicks++ }),
                ActionButton({ label: 'state', icon: 'code', state: new Signal('error'), hidden, onClick: () => {} }),
                ActionButton({ label: 'fit', icon: 'fit', onClick: () => {} }),
            ],
        });
        const host = mount(bar);
        const buttons = [...host.querySelectorAll('button')] as HTMLButtonElement[];

        assert.equal(bar.getAttribute('role'), 'toolbar');
        assert.equal(buttons[0].getAttribute('aria-label'), 'play (space)');
        assert.equal(buttons[0].querySelector('svg')!.dataset.icon, 'play');
        assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
        building.set(false);
        assert.equal(buttons[0].querySelectorAll('svg').length, 1);
        assert.equal(buttons[0].querySelector('svg')!.dataset.icon, 'stop');
        assert.equal(buttons[0].getAttribute('aria-pressed'), 'false');
        assert.equal(buttons[1].getAttribute('data-state'), 'error');

        buttons[0].click();
        assert.equal(clicks, 1);

        hidden.set(true);
        buttons[0].focus();
        key(buttons[0], 'ArrowRight');
        assert.equal(document.activeElement, buttons[2]); // (the hidden one is skipped)
        key(buttons[2], 'ArrowRight');
        assert.equal(document.activeElement, buttons[0]); // (and it wraps)
        unmount(host);
    },

    'StatusBar: separators only between items with text; the message and its error look'() {
        const message = new Signal<string | { text: string; error?: boolean } | null>(null);
        const empty = new Signal('');
        const bar = StatusBar({ message, hint: 'Wheel zoom', children: ['3 models', empty, <b>10 voxels</b>] });
        const host = mount(bar);
        const items = [...host.querySelectorAll('.smoke-status-item')] as HTMLElement[];
        const sep = (el: Element) => getComputedStyle(el, '::before').content;

        assert.equal(sep(items[0]), 'none');
        assert.equal(getComputedStyle(items[1]).display, 'none');
        assert.equal(sep(items[2]), '"·"');
        empty.set('5 fps');
        assert.equal(sep(items[1]), '"·"');

        const text = host.querySelector('.smoke-status-message') as HTMLElement;
        message.set({ text: 'Saved', error: false });
        assert.equal(text.textContent, 'Saved');
        message.set({ text: 'Failed', error: true });
        assert.ok(text.classList.contains('smoke-status-error'));
        message.set('ok');
        assert.ok(!text.classList.contains('smoke-status-error'));
        assert.equal(host.querySelector('.smoke-status-hint')!.textContent, 'Wheel zoom');
        unmount(host);
    },

    async 'toast: stacks, goes after its time, a click runs onClick and dismisses it, dismiss() ends it early'() {
        toast('short', { ms: 30 });
        let opened = 0;
        toast('click me', { ms: 0, onClick: () => opened++ });
        const stay = toast('stays', { ms: 0, kind: 'error' });
        const stack = document.querySelector('.smoke-toasts')!;
        assert.equal(stack.children.length, 3);
        assert.equal(stack.children[2].getAttribute('role'), 'alert');

        await wait(250);
        assert.equal(stack.children.length, 2);
        (stack.children[0] as HTMLElement).click();
        assert.equal(opened, 1);
        stay();
        await wait(250);
        assert.equal(stack.children.length, 0);
    },

    'Meter: fills by value between min and max, clamped, with its readout and a Signal colour'() {
        const hp = new Signal(50);
        const color = new Signal('red');
        const host = mount(<Meter label="Health" value={hp} min={0} max={100} text={Signal.computed(() => `${hp.get()} / 100`)} color={color} />);
        const fill = host.querySelector('.smoke-meter-fill') as HTMLElement;
        const bar = host.querySelector('[role="meter"]') as HTMLElement;

        assert.equal(fill.style.transform, 'scaleX(0.5)');
        assert.ok(host.textContent!.includes('50 / 100'));
        hp.set(150);
        assert.equal(fill.style.transform, 'scaleX(1)');
        assert.equal(bar.getAttribute('aria-valuenow'), '100');
        hp.set(-5);
        assert.equal(fill.style.transform, 'scaleX(0)');
        assert.equal(fill.style.background, 'red');
        color.set('green');
        assert.equal(fill.style.background, 'green');
        unmount(host);

        const loading = mount(<Meter value={new Signal(0.3)} progress thin />);
        assert.ok(loading.querySelector('[role="progressbar"]'));
        assert.ok(!loading.querySelector('.smoke-meter-head'));
        unmount(loading);
    },

    'Vec3Group: fields gives three number fields, sliders stay the default'() {
        const [x, y, z] = [new Signal(1), new Signal(2), new Signal(3)];
        const fields = mount(<Vec3Group title="Size" x={x} y={y} z={z} fields step={1} min={1} />);
        const inputs = [...fields.querySelectorAll('input')] as HTMLInputElement[];
        assert.equal(inputs.map((i) => i.type).join(), 'number,number,number');
        inputs[1].value = '0';
        inputs[1].dispatchEvent(new Event('change'));
        assert.equal(y.get(), 1); // (kept to min)
        unmount(fields);

        const sliders = mount(<Vec3Group title="Pos" x={x} y={y} z={z} min={0} max={10} />);
        assert.equal([...sliders.querySelectorAll('input')].map((i) => i.type).join(), 'range,range,range');
        unmount(sliders);
    },

    async 'promptBox: fields by type, required ones block OK, Cancel gives null'() {
        const answer = promptBox('New user', {
            message: 'Who?',
            fields: [
                { name: 'name', label: 'Name', required: true },
                { name: 'age', label: 'Age', type: 'number', value: 30, min: 0 },
                { name: 'admin', label: 'Admin', type: 'checkbox', value: true },
                { name: 'role', label: 'Role', type: 'select', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], value: 'b' },
            ],
        });
        await wait(0);
        const dialog = document.querySelector('dialog.smoke-ask') as HTMLDialogElement;
        const form = dialog.querySelector('form') as HTMLFormElement;
        const name = dialog.querySelector('input[name="name"]') as HTMLInputElement;
        assert.equal(document.activeElement, name);

        form.requestSubmit();
        assert.ok(dialog.open); // (name is required)
        name.value = 'Ada';
        form.requestSubmit();
        assert.deepEqual(await answer, { name: 'Ada', age: 30, admin: true, role: 'b' });
        assert.ok(!document.querySelector('dialog.smoke-ask'));

        const cancelled = promptBox('Rename', { fields: [{ name: 'n', label: 'Name', value: 'x' }] });
        await wait(0);
        (document.querySelector('dialog.smoke-ask .smoke-ask-button:not(.primary)') as HTMLButtonElement).click();
        assert.equal(await cancelled, null);
    },

    async 'Tree: rows from data, folding, selection by click and keys, filter, rename, drag into a group'() {
        const nodes = new Signal<TreeNode[]>([
            { id: 'g', label: 'Group', info: '2 objects', children: [{ id: 'a', label: 'Apple' }, { id: 'b', label: 'Bean', hidden: true }] },
            { id: 'c', label: 'Carrot' },
        ]);
        const selected = new Signal<string | null>(null);
        const activated: string[] = [], renamed: string[] = [], toggled: string[] = [], moved: string[] = [];
        const host = mount(Tree({
            label: 'Scene', nodes, selected, filter: true,
            onActivate: (id) => activated.push(id),
            onRename: (id, name) => renamed.push(`${id}=${name}`),
            onToggleHidden: (id) => toggled.push(id),
            onMove: (id, parent) => moved.push(`${id}>${parent}`),
        }));
        const rows = () => [...host.querySelectorAll('.smoke-tree-row')] as HTMLElement[];
        const ids = () => rows().map((r) => r.dataset.id).join();

        assert.equal(ids(), 'g,a,b,c');
        assert.equal(rows()[0].tabIndex, 0);
        assert.equal(rows()[1].style.paddingLeft, '18px');
        assert.ok(rows()[2].classList.contains('smoke-tree-hidden'));

        rows()[1].click();
        assert.equal(selected.get(), 'a');
        assert.equal(rows()[1].getAttribute('aria-selected'), 'true');
        rows()[1].focus();
        key(rows()[1], 'ArrowDown');
        assert.equal(selected.get(), 'b');
        key(document.activeElement!, 'ArrowLeft'); // (to its group)
        assert.equal(selected.get(), 'g');
        key(document.activeElement!, 'ArrowLeft'); // (folds it)
        assert.equal(ids(), 'g,c');
        key(rows()[0], 'ArrowRight');
        assert.equal(ids(), 'g,a,b,c');
        key(rows()[0], 'Enter');
        assert.equal(activated.join(), 'g');

        (rows()[3].querySelector('.smoke-tree-eye') as HTMLButtonElement).click();
        assert.equal(toggled.join(), 'c');

        // rename with F2
        key(rows()[3], 'F2');
        const input = host.querySelector('.smoke-tree-rename') as HTMLInputElement;
        input.value = 'Carrots';
        key(input, 'Enter');
        assert.equal(renamed.join(), 'c=Carrots');

        // drag: onto a group, onto the list's end, and not into itself
        const drag = (from: HTMLElement, to: HTMLElement) => {
            const data = new DataTransfer();
            from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }));
            to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }));
            to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
            from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: data }));
        };
        drag(rows()[3], rows()[0]);
        drag(rows()[1], host.querySelector('.smoke-tree-list')!);
        drag(rows()[0], rows()[0]);
        assert.equal(moved.join(), 'c>g,a>null,g>null');

        // a new tree: rebuilt on the next frame, the selection kept
        nodes.set([{ id: 'c', label: 'Carrot' }, { id: 'd', label: 'Daikon' }]);
        selected.set('d');
        await frame();
        assert.equal(ids(), 'c,d');
        assert.equal(rows()[1].getAttribute('aria-selected'), 'true');

        // the filter: matches, flat
        const search = host.querySelector('.smoke-tree-filter') as HTMLInputElement;
        search.value = 'dai';
        search.dispatchEvent(new Event('input'));
        await frame();
        assert.equal(ids(), 'd');
        search.value = 'zzz';
        search.dispatchEvent(new Event('input'));
        await frame();
        assert.ok(host.textContent!.includes('Nothing matches'));
        unmount(host);
    },

    'Tree: past maxRows the rest are summarized'() {
        const many = Array.from({ length: 12 }, (_, i) => ({ id: String(i), label: `Item ${i}` }));
        const host = mount(Tree({ label: 'Big', nodes: new Signal(many), selected: new Signal<string | null>(null), maxRows: 5 }));
        assert.equal(host.querySelectorAll('.smoke-tree-row').length, 5);
        assert.ok(host.textContent!.includes('The first 5 of 12 shown'));
        unmount(host);
    },

    'Menu: opens, picks, opens a submenu built fresh, closes on Escape and outside clicks'() {
        const picked: string[] = [];
        let recentCalls = 0;
        const name = new Signal('Untitled');
        const host = mount(Menu({
            label: name,
            items: [
                { label: 'New', shortcut: 'Alt+N', onSelect: () => picked.push('new') },
                'separator',
                { label: 'Recent', items: () => { recentCalls++; return [{ label: 'One', onSelect: () => picked.push('one') }, { note: 'That is all' }]; } },
                { label: 'Gone', disabled: true, onSelect: () => picked.push('gone') },
            ],
        }));
        const button = host.querySelector('.smoke-menu-button') as HTMLButtonElement;
        const list = () => host.querySelector(':scope .smoke-menu > .smoke-menu-list') as HTMLElement | null;

        assert.ok(button.textContent!.includes('Untitled'));
        name.set('Doc •');
        assert.ok(button.textContent!.includes('Doc •'));

        button.click();
        assert.equal(button.getAttribute('aria-expanded'), 'true');
        const items = [...list()!.querySelectorAll('.smoke-menu-item')] as HTMLButtonElement[];
        assert.equal(document.activeElement, items[0]);
        key(items[0], 'ArrowDown');
        assert.equal(document.activeElement, items[1]); // (past the separator; the disabled one is skipped next)
        key(items[1], 'ArrowDown');
        assert.equal(document.activeElement, items[0]);

        // the submenu, by key
        key(items[0], 'ArrowDown');
        key(items[1], 'ArrowRight');
        const sub = host.querySelector('.smoke-menu-sub') as HTMLElement;
        assert.ok(sub);
        assert.equal(recentCalls, 1);
        assert.ok(sub.textContent!.includes('That is all'));
        key(document.activeElement!, 'ArrowLeft');
        assert.ok(!host.querySelector('.smoke-menu-sub'));
        assert.equal(document.activeElement, items[1]);
        items[1].click();
        (host.querySelector('.smoke-menu-sub .smoke-menu-item') as HTMLButtonElement).click();
        assert.equal(picked.join(), 'one');
        assert.equal(list(), null);
        assert.equal(document.activeElement, button);

        button.click();
        (list()!.querySelector('.smoke-menu-item') as HTMLButtonElement).click();
        assert.equal(picked.join(), 'one,new');

        button.click();
        key(document.activeElement!, 'Escape');
        assert.equal(list(), null);
        button.click();
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        assert.equal(list(), null);
        assert.equal(recentCalls, 2);
        unmount(host);
    },

    'Menu: the back key closes a submenu with nothing to move to (only a note), from its own item'() {
        for (const align of ['start', 'end'] as const) {
            const host = mount(Menu({ label: 'File', align, items: [
                { label: 'Recent', items: () => [{ note: 'No other documents yet' }] },
                { label: 'Export', items: [{ label: 'PNG', onSelect: () => {} }] },
            ] }));
            const [into, back] = align === 'end' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowRight', 'ArrowLeft'];
            (host.querySelector('.smoke-menu-button') as HTMLButtonElement).click();
            const [recent, exportItem] = [...host.querySelectorAll('.smoke-menu > .smoke-menu-list > .smoke-menu-anchor > .smoke-menu-item')] as HTMLButtonElement[];
            assert.equal(document.activeElement, recent);
            key(recent, into);
            assert.ok(host.querySelector('.smoke-menu-sub')!.textContent!.includes('No other documents yet'), align);
            assert.equal(document.activeElement, recent); // (nothing in it to focus)
            key(recent, back);
            assert.ok(!host.querySelector('.smoke-menu-sub'), `${align}: closed`);
            assert.equal(document.activeElement, recent);
            assert.ok(host.querySelector('.smoke-menu > .smoke-menu-list'), `${align}: the menu stays open`);
            // (a submenu with items is unchanged: back from inside it closes it)
            key(exportItem, into);
            assert.ok(document.activeElement!.textContent!.startsWith('PNG'), align);
            key(document.activeElement!, back);
            assert.ok(!host.querySelector('.smoke-menu-sub'), `${align}: Export closed`);
            assert.equal(document.activeElement, exportItem);
            unmount(host);
        }
    },

    'Select: bound to a Signal, or a menu of actions that goes back to its placeholder'() {
        const mode = new Signal('b');
        const options = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
        const bound = mount(Select({ options, signal: mode }));
        const select = bound.querySelector('select') as HTMLSelectElement;
        assert.equal(select.value, 'b');
        mode.set('a');
        assert.equal(select.value, 'a');
        select.value = 'b';
        select.dispatchEvent(new Event('change'));
        assert.equal(mode.get(), 'b');
        unmount(bound);

        const picks: string[] = [];
        const list = new Signal(options);
        const actions = mount(Select({ options: list, placeholder: 'Examples', onPick: (v) => picks.push(v) }));
        const menu = actions.querySelector('select') as HTMLSelectElement;
        assert.equal(menu.value, '');
        assert.equal(menu.selectedOptions[0].textContent, 'Examples');
        menu.value = 'a';
        menu.dispatchEvent(new Event('change'));
        assert.equal(picks.join(), 'a');
        assert.equal(menu.value, '');
        list.set([...options, { value: 'c', label: 'C' }]);
        assert.equal(menu.options.length, 4);
        unmount(actions);
    },

    'SheetGrip and BottomSheet: drag and keys set the fraction, kept in range; open hides it'() {
        const box = document.createElement('div');
        box.style.cssText = 'position: fixed; left: 0; top: 0; width: 300px; height: 400px;';
        document.body.append(box);
        const fraction = new Signal(0.5);
        const open = new Signal(true);
        const sheet = BottomSheet({ fraction, open, label: 'Controls', children: <p>hi</p> });
        box.append(sheet);
        const grip = sheet.querySelector('.smoke-sheet-grip') as HTMLElement;

        assert.equal(sheet.style.height, '50%');
        grip.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', clientY: 200, bubbles: true }));
        assert.ok(box.classList.contains('smoke-resizing'));
        dispatchEvent(new PointerEvent('pointermove', { clientY: 100 }));
        assert.equal(fraction.get(), 0.75);
        dispatchEvent(new PointerEvent('pointermove', { clientY: 0 }));
        assert.equal(fraction.get(), 0.85);
        dispatchEvent(new PointerEvent('pointerup', {}));
        assert.ok(!box.classList.contains('smoke-resizing'));
        assert.equal(sheet.style.height, '85%');

        key(grip, 'ArrowDown');
        assert.ok(Math.abs(fraction.get() - 0.8) < 1e-9);
        assert.equal(grip.getAttribute('aria-valuenow'), '80');
        open.set(false);
        assert.ok(sheet.hidden);
        box.remove();

        // a grip on its own, in a container it's told about
        const other = document.createElement('div');
        other.style.cssText = 'position: fixed; top: 0; height: 100px; width: 100px;';
        document.body.append(other);
        const f = new Signal(0.5);
        const lone = SheetGrip({ fraction: f, min: 0.1, max: 0.9, container: () => other });
        document.body.append(lone);
        lone.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'pen', clientY: 50, bubbles: true }));
        dispatchEvent(new PointerEvent('pointermove', { clientY: 80 }));
        dispatchEvent(new PointerEvent('pointerup', {}));
        assert.ok(Math.abs(f.get() - 0.2) < 1e-9);
        lone.remove();
        other.remove();
    },

    'touchMode: one Signal for the page, on with a touch and off with a key'() {
        const mode = touchMode();
        assert.equal(touchMode(), mode);
        dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }));
        assert.equal(mode.get(), true);
        dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
        assert.equal(mode.get(), false);
    },

    'Stick: one-way and two-way values, the dead zone, back to 0 on release'() {
        const seen: [number, number][] = [];
        const host = mount(Stick({ onChange: (x, y) => seen.push([x, y]), radius: 50, deadZone: 0.1, floating: true }));
        const zone = host.querySelector('.smoke-stick') as HTMLElement;
        zone.style.cssText = 'position: fixed; left: 0; top: 0; width: 300px; height: 300px;';

        pointer(zone, 'pointerdown', 100, 100);
        assert.deepEqual(seen.at(-1), [0, 0]);
        assert.ok(zone.classList.contains('smoke-stick-active'));
        pointer(zone, 'pointermove', 102, 100); // (inside the dead zone)
        assert.deepEqual(seen.at(-1), [0, 0]);
        pointer(zone, 'pointermove', 200, 100); // (past the edge: 1)
        assert.deepEqual(seen.at(-1), [1, 0]);
        pointer(zone, 'pointermove', 100, 50); // (up is +y)
        assert.deepEqual(seen.at(-1), [0, 1]);
        pointer(zone, 'pointermove', 100, 200, 99); // (another finger: ignored)
        assert.deepEqual(seen.at(-1), [0, 1]);
        pointer(zone, 'pointerup', 100, 50);
        assert.deepEqual(seen.at(-1), [0, 0]);
        assert.ok(!zone.classList.contains('smoke-stick-active'));
        unmount(host);

        const steer: number[] = [];
        const rail = mount(Stick({ axis: 'x', onChange: (x, y) => { steer.push(x); assert.equal(y, 0); }, deadZone: 0 }));
        const r = rail.querySelector('.smoke-stick') as HTMLElement;
        r.style.cssText = 'position: fixed; left: 0; top: 0; width: 260px; height: 80px;';
        pointer(r, 'pointerdown', 230, 10); // (off-centre: a value at once)
        assert.ok(steer.at(-1)! > 0.9);
        pointer(r, 'pointerup', 230, 10);
        unmount(rail);
    },

    async 'PadButton: press and hold, repeats while held, a keyboard click presses once'() {
        const presses: boolean[] = [], holds: boolean[] = [];
        const host = mount(PadButton({ label: '↑', repeat: true, onPress: (r) => presses.push(r), onHold: (d) => holds.push(d) }));
        const pad = host.querySelector('button') as HTMLButtonElement;

        pointer(pad, 'pointerdown');
        assert.ok(pad.classList.contains('smoke-pad-down'));
        await wait(560);
        pointer(pad, 'pointerup');
        assert.equal(presses[0], false);
        assert.ok(presses.length >= 3 && presses.slice(1).every((r) => r));
        assert.deepEqual(holds, [true, false]);
        const n = presses.length;
        await wait(150);
        assert.equal(presses.length, n); // (stopped)

        pad.dispatchEvent(new MouseEvent('click', { detail: 0, bubbles: true }));
        assert.equal(presses.length, n + 1);
        unmount(host);
    },

    'PageConsole: copies the console while mounted, keeps the last max lines, puts it back on unmount'() {
        const real = console.log;
        const host = mount(PageConsole({ max: 3 }));
        console.log('one', { a: 1 });
        console.warn('two');
        console.error(new Error('three'));
        console.info('four');
        const lines = [...host.querySelectorAll('.smoke-console-line')];
        assert.equal(lines.length, 3);
        assert.equal(lines[0].textContent, 'two');
        assert.ok(lines[0].classList.contains('smoke-console-warn'));
        assert.ok(lines[1].textContent!.includes('three'));
        unmount(host);
        assert.equal(console.log, real);
    },

    'FullscreenButton: an ActionButton with the fullscreen icon'() {
        const host = mount(FullscreenButton({}));
        const button = host.querySelector('button') as HTMLButtonElement;
        assert.ok(button.classList.contains('smoke-action'));
        assert.equal(button.querySelector('svg')!.dataset.icon, 'fullscreen');
        assert.equal(button.hidden, !document.fullscreenEnabled);
        unmount(host);
    },
};
