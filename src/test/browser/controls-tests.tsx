// The controls moved in from proc-gen's src/ui, in a real DOM.
import { assert, type TestSuite } from '../assert';
import { Signal } from '../../signal';
import { unmount } from '../../smoke-ui';
import { Button, Choices, NumberField, Section, SeedField, Slider, Stat, Toggle, visibleWhen } from '../../smoke-ui/components';

/** renders into the page (events like change need a connected element); call the result to clean up */
const mount = (node: Node): HTMLElement => {
    const host = document.createElement('div');
    host.append(node);
    document.body.append(host);
    return host;
};

const commit = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('change'));
};

export const controlsTests: TestSuite = {
    'Slider: format shows the value its way, and follows the Signal'() {
        const v = new Signal(0.5);
        const host = mount(<Slider label="v" signal={v} min={0} max={1} step={0.01} format={(n) => n.toFixed(2)} />);
        const range = host.querySelector('input') as HTMLInputElement;

        assert.ok(host.textContent!.includes('0.50'));
        v.set(0.25);
        assert.ok(host.textContent!.includes('0.25'));
        range.value = '0.75';
        range.dispatchEvent(new Event('input'));
        assert.equal(v.get(), 0.75);
        unmount(host);
    },

    'Slider: without format it shows the raw value (as before)'() {
        const host = mount(<Slider label="n" signal={new Signal(3)} min={0} max={10} />);
        assert.ok(host.textContent!.endsWith('3'));
        unmount(host);
    },

    'Choices: radio buttons, clicks and arrow / Home / End keys'() {
        const mode = new Signal<'a' | 'b' | 'c'>('a');
        const host = mount(<Choices label="mode" signal={mode} options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C' }]} />);
        const group = host.querySelector('[role="radiogroup"]') as HTMLElement;
        const radios = [...host.querySelectorAll('[role="radio"]')] as HTMLButtonElement[];
        const checked = () => radios.map((r) => r.getAttribute('aria-checked')).join();
        const key = (k: string) => group.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));

        assert.equal(checked(), 'true,false,false');
        assert.equal(radios[0].getAttribute('tabindex'), '0');
        radios[1].click();
        assert.equal(mode.get(), 'b');
        key('ArrowRight');
        assert.equal(mode.get(), 'c');
        key('ArrowRight'); // stays at the end
        assert.equal(mode.get(), 'c');
        key('Home');
        assert.equal(checked(), 'true,false,false');
        key('End');
        assert.equal(document.activeElement, radios[2]);
        unmount(host);
    },

    'NumberField: commits within min and max; bad input puts the old value back'() {
        const n = new Signal(5);
        const host = mount(<NumberField label="n" signal={n} min={0} max={10} />);
        const input = host.querySelector('input') as HTMLInputElement;

        assert.equal(input.min, '0');
        assert.equal(input.max, '10');
        commit(input, '7');
        assert.equal(n.get(), 7);
        commit(input, '99');
        assert.equal(n.get(), 10);
        assert.equal(input.value, '10');
        commit(input, 'abc');
        assert.equal(n.get(), 10);
        n.set(3);
        assert.equal(input.value, '3');
        unmount(host);
    },

    'SeedField: whole seeds only; the dice picks a new one'() {
        const seed = new Signal(42);
        const host = mount(<SeedField signal={seed} />);
        const input = host.querySelector('input') as HTMLInputElement;

        commit(input, '-3');
        assert.equal(seed.get(), 42);
        assert.equal(input.value, '42');
        commit(input, '1234');
        assert.equal(seed.get(), 1234);
        (host.querySelector('button') as HTMLButtonElement).click();
        assert.ok(seed.get() !== 1234 && Number.isInteger(seed.get()) && seed.get() >= 0);
        unmount(host);
    },

    'Toggle: a switch that flips its Signal'() {
        const on = new Signal(false);
        const host = mount(<Toggle label="on" signal={on} />);
        const sw = host.querySelector('[role="switch"]') as HTMLButtonElement;

        assert.equal(sw.getAttribute('aria-checked'), 'false');
        sw.click();
        assert.equal(on.get(), true);
        assert.equal(sw.getAttribute('aria-checked'), 'true');
        unmount(host);
    },

    'Button: primary; disabled follows its Signal, and lets go on unmount'() {
        let clicks = 0;
        const off = new Signal(true);
        const host = mount(<Button primary disabled={off} onClick={() => clicks++}>go</Button>);
        const button = host.querySelector('button') as HTMLButtonElement;

        assert.equal(button.disabled, true);
        button.click();
        off.set(false);
        button.click();
        assert.equal(clicks, 1);
        unmount(host);
        off.set(true);
        assert.equal(button.disabled, false); // unbound
    },

    'Section: a details element, open unless told otherwise'() {
        const open = mount(<Section title="a"><i>x</i></Section>);
        const shut = mount(<Section title="b" open={false} />);

        assert.equal((open.firstChild as HTMLDetailsElement).open, true);
        assert.equal((shut.firstChild as HTMLDetailsElement).open, false);
        assert.equal(open.querySelector('summary')!.textContent, 'a');
        unmount(open);
        unmount(shut);
    },

    'Stat: a label and a value, plain or a Signal'() {
        const fps = new Signal(60);
        const host = mount(<div><Stat label="fps" value={fps} /><Stat label="mode" value="edit" color="red" /></div>);

        fps.set(30);
        assert.ok(host.textContent!.includes('fps30'));
        assert.ok(host.textContent!.includes('modeedit'));
        unmount(host);
    },

    'visibleWhen: a display value that follows a condition'() {
        const advanced = new Signal(false);
        const host = mount(<div style={{ display: visibleWhen(advanced, 'flex') }}>more</div>);
        const el = host.firstChild as HTMLElement;

        assert.equal(el.style.display, 'none');
        advanced.set(true);
        assert.equal(el.style.display, 'flex');
        unmount(host);
    },
};
