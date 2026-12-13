// smoke-ui components in a real DOM: the default theme, and controls bound to Signals.
import { assert, type TestSuite } from '../assert';
import { Signal } from '../../signal';
import { Checkbox, Panel, Slider, setTheme } from '../../smoke-ui/components';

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
};
