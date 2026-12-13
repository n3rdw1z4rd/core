import { assert, type TestSuite } from './assert';
import { ComputedSignal, Signal } from '../signal';
import { smoke } from '../smoke-ui/vite-plugin';

const throws = (fn: () => unknown): boolean => {
    try {
        fn();
        return false;
    } catch {
        return true;
    }
};

export const signalTests: TestSuite = {
    'Signal: subscribe calls back at once, then on each change; same value is ignored'() {
        const s = new Signal(1);
        const seen: number[] = [];
        const unsubscribe = s.subscribe((v) => seen.push(v));

        s.set(2);
        s.set(2);
        unsubscribe();
        s.set(3);

        assert.deepEqual(seen, [1, 2]);
    },

    'Signal.computed: follows the Signals it reads'() {
        const w = new Signal(2), h = new Signal(3);
        const area = Signal.computed(() => w.get() * h.get());

        assert.ok(area instanceof ComputedSignal);
        assert.ok(area instanceof Signal);
        assert.equal(area.get(), 6);

        w.set(4);
        assert.equal(area.get(), 12);
        h.set(5);
        assert.equal(area.get(), 20);
    },

    'Signal.computed: dependencies are found again on each run (branches)'() {
        const useA = new Signal(true), a = new Signal('a'), b = new Signal('b');
        let runs = 0;
        const pick = Signal.computed(() => {
            runs++;
            return useA.get() ? a.get() : b.get();
        });

        b.set('B'); // not read yet: no rerun
        assert.equal(runs, 1);

        useA.set(false);
        assert.equal(pick.get(), 'B');

        a.set('A'); // no longer read: no rerun
        assert.equal(runs, 2);
    },

    'Signal.computed: subscribers hear changes; a computed can read a computed'() {
        const n = new Signal(1);
        const double = Signal.computed(() => n.get() * 2);
        const label = Signal.computed(() => `n×2 = ${double.get()}`);
        const seen: string[] = [];

        label.subscribe((v) => seen.push(v));
        n.set(5);

        assert.deepEqual(seen, ['n×2 = 2', 'n×2 = 10']);
    },

    'ComputedSignal: set throws; dispose stops following'() {
        const n = new Signal(1);
        const double = Signal.computed(() => n.get() * 2);

        assert.ok(throws(() => (double as Signal<number>).set(7)));
        assert.equal(double.get(), 2);

        double.dispose();
        n.set(10);
        assert.equal(double.get(), 2);
    },

    'Signal.computed: reading inside a calculation does not leak to an outer one'() {
        const a = new Signal(1), b = new Signal(10);
        let outerRuns = 0;
        const outer = Signal.computed(() => {
            outerRuns++;
            Signal.computed(() => b.get()).dispose(); // tracked by the inner one only
            return a.get();
        });

        b.set(20);
        assert.equal(outerRuns, 1);
        a.set(2);
        assert.equal(outer.get(), 2);
    },

    'smoke-ui vite plugin: points JSX at core'() {
        const plugin = smoke();
        assert.equal(plugin.name, 'smoke-ui');
        assert.equal(plugin.config().oxc.jsx.importSource, '@n3rdw1z4rd/core');
    },
};
