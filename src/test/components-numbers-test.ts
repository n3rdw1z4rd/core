// smoke-ui components: numbers (moved from smoke-ui-components' vitest tests)
import { assert, type TestSuite } from './assert';
import { stepValue, wheelPixels } from '../smoke-ui/components/numbers';

const none = { min: NaN, max: NaN, step: NaN };

export const numbersTests: TestSuite = {
    'stepValue: moves by whole steps, either way'() {
        assert.equal(stepValue(5, 1, { ...none, step: 1 }), 6);
        assert.equal(stepValue(5, -3, { ...none, step: 1 }), 2);
        assert.equal(stepValue(5, 2, { ...none, step: 5 }), 15);
        assert.equal(stepValue(5, 1, none), 6); // (no step: 1)
    },

    'stepValue: keeps within min and max'() {
        assert.equal(stepValue(250, 10, { min: 1, max: 256, step: 1 }), 256);
        assert.equal(stepValue(3, -10, { min: 1, max: 256, step: 1 }), 1);
    },

    'stepValue: leaves no floating-point dust'() {
        assert.equal(stepValue(0.1, 2, { ...none, step: 0.1 }), 0.3);
        assert.equal(stepValue(0.25, 3, { ...none, step: 0.25 }), 1);
        assert.equal(stepValue(0.69, 1, { ...none, step: 0.25 }), 0.94);
    },

    'stepValue: starts an empty field from min, or 0'() {
        assert.equal(stepValue(NaN, 1, { min: 4, max: NaN, step: 1 }), 5);
        assert.equal(stepValue(NaN, -1, none), -1);
    },

    'wheelPixels: makes lines and pages px, and takes a sideways scroll (Shift + wheel) as one'() {
        assert.equal(wheelPixels({ deltaX: 0, deltaY: 100, deltaMode: 0 }), 100);
        assert.equal(wheelPixels({ deltaX: 0, deltaY: -3, deltaMode: 1 }), -120);
        assert.equal(wheelPixels({ deltaX: 100, deltaY: 0, deltaMode: 0 }), 100);
    },
};
