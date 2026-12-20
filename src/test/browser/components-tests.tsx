// smoke-ui components in a real DOM: the default theme, and controls bound to Signals.
import { assert, type TestSuite } from '../assert';
import { Signal } from '../../signal';
import { Checkbox, Panel, Slider, busyBox, pickFiles, setTheme } from '../../smoke-ui/components';

const rootVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name);

export const componentsTests: TestSuite = {
    'components: the default theme is on :root once a component renders'() {
        <Panel title="t" />;
        assert.equal(rootVar('--smoke-bg'), '#1e1e1e');
    },

    'components: setTheme changes only the values given'() {
        setTheme({ accent: '#ff4477' });
        assert.equal(rootVar('--smoke-accent'), '#ff4477');
        assert.equal(rootVar('--smoke-bg'), '#1e1e1e');
        setTheme({ accent: '#4477ff' });
    },

    'components: Slider and Checkbox follow their Signals, both ways'() {
        const n = new Signal(5), on = new Signal(false);
        const panel = (
            <Panel title="p">
                <Slider label="n" signal={n} min={0} max={10} />
                <Checkbox label="on" signal={on} />
            </Panel>
        ) as HTMLElement;
        document.body.append(panel); // (a click only fires change on a connected input)
        const range = panel.querySelector('input[type="range"]') as HTMLInputElement;
        const box = panel.querySelector('input[type="checkbox"]') as HTMLInputElement;

        n.set(7);
        on.set(true);
        assert.equal(range.value, '7');
        assert.equal(box.checked, true);

        range.value = '2';
        range.dispatchEvent(new Event('input'));
        box.click();
        assert.equal(n.get(), 2);
        assert.equal(on.get(), false);
        panel.remove();
    },

    async 'components: pickFiles keeps its input in the page until the dialog closes'() {
        const click = HTMLInputElement.prototype.click;
        HTMLInputElement.prototype.click = function () {}; // no real dialog in a test
        try {
            const inputs = () => [...document.body.querySelectorAll<HTMLInputElement>('input[type=file]')];
            const before = inputs().length;
            const picked = pickFiles({ accept: ['.json', 'application/json'], multiple: true });
            const input = inputs().at(-1)!;
            assert.equal(inputs().length, before + 1);
            assert.ok(input.hidden, 'the input is hidden');
            assert.equal(input.accept, '.json,application/json');
            assert.ok(input.multiple, 'multiple is passed on');
            const dt = new DataTransfer();
            dt.items.add(new File(['{}'], 'a.json', { type: 'application/json' }));
            input.files = dt.files;
            input.dispatchEvent(new Event('change'));
            const files = await picked;
            assert.deepEqual(files.map((f) => f.name), ['a.json']);
            assert.equal(inputs().length, before);

            const cancelled = pickFiles();
            const second = inputs().at(-1)!;
            assert.equal(second.accept, '');
            assert.equal(second.multiple, false);
            second.dispatchEvent(new Event('cancel'));
            assert.deepEqual(await cancelled, []);
            assert.equal(inputs().length, before);
        } finally {
            HTMLInputElement.prototype.click = click;
        }
    },

    async 'components: busyBox shows a modal while the work runs, shares it when nested, and closes after'() {
        const dialogs = () => [...document.querySelectorAll<HTMLDialogElement>('dialog.smoke-busy')];
        let release!: () => void;
        const step = new Signal('Reading a.glb…');
        const outer = busyBox(step, () => new Promise<string>((r) => { release = () => r('done'); }));
        assert.equal(dialogs().length, 1);
        const dialog = dialogs()[0];
        assert.ok(dialog.open && dialog.matches(':modal'), 'a modal dialog');
        assert.equal(dialog.textContent, 'Reading a.glb…');
        step.set('Reading b.glb…');
        assert.equal(dialog.textContent, 'Reading b.glb…');
        const cancel = new Event('cancel', { cancelable: true });
        dialog.dispatchEvent(cancel);
        assert.ok(cancel.defaultPrevented, 'Escape does not close it');

        // a nested call shares the dialog and shows its message until it's done
        let ran = false;
        await busyBox('Making textures…', () => { ran = true; assert.equal(dialogs().length, 1); assert.equal(dialog.textContent, 'Making textures…'); });
        assert.ok(ran);
        assert.equal(dialog.textContent, 'Reading b.glb…');

        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        release();
        assert.equal(await outer, 'done');
        assert.equal(dialogs().length, 0);

        // a failure rejects, and closes it too
        let error = '';
        await busyBox('Failing…', () => { throw new Error('nope'); }).catch((e: Error) => { error = e.message; });
        assert.equal(error, 'nope');
        assert.equal(dialogs().length, 0);
    },
};

