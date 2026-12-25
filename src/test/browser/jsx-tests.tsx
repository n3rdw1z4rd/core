// The JSX runtime (smoke-ui), in a real DOM. Compiled with core's tsconfig: jsxImportSource is
// @n3rdw1z4rd/core, resolved to src/smoke-ui by the bundler's alias (scripts/browser-tests.mjs).
import { assert, type TestSuite } from '../assert';
import { Signal } from '../../signal';
import { Fragment, onCleanup, unmount } from '../../smoke-ui';

export const jsxTests: TestSuite = {
    'jsx: null, undefined and booleans render nothing; 0 renders'() {
        const no = false as boolean;
        const el = <p>{null}{undefined}{no}{true}{no && <b />}{no ? <i /> : null}{0}{[null, 'x']}</p> as HTMLElement;
        assert.equal(el.textContent, '0x');
        assert.equal(el.children.length, 0);
    },

    'jsx: builds real elements, with props, className and children'() {
        const el = <div className="box" id="a" title="t"><span>hi</span>{' '}{42}</div> as HTMLElement;

        assert.equal(el.tagName, 'DIV');
        assert.equal(el.getAttribute('class'), 'box');
        assert.equal(el.id, 'a');
        assert.equal(el.textContent, 'hi 42');
    },

    'jsx: a Signal child, prop and style value stay bound'() {
        const text = new Signal('one'), title = new Signal('a'), color = new Signal('red');
        const el = <p title={title} style={{ color }}>{text}</p> as HTMLElement;

        text.set('two');
        title.set('b');
        color.set('blue');

        assert.equal(el.textContent, 'two');
        assert.equal(el.title, 'b');
        assert.equal(el.style.color, 'blue');
    },

    'jsx: a ComputedSignal binds like any Signal'() {
        const n = new Signal(1);
        const el = <b>{Signal.computed(() => `n = ${n.get()}`)}</b> as HTMLElement;

        n.set(3);
        assert.equal(el.textContent, 'n = 3');
    },

    'jsx: on* props become listeners; value and checked are properties'() {
        let clicks = 0;
        const checked = new Signal(false);
        const button = <button onClick={() => clicks++}>go</button> as HTMLButtonElement;
        const box = <input type="checkbox" checked={checked} /> as HTMLInputElement;

        button.click();
        checked.set(true);

        assert.equal(clicks, 1);
        assert.equal(box.checked, true);
    },

    'jsx: components and fragments'() {
        const Greet = (props: { name: string }) => <em>hello {props.name}</em>;
        const frag = <><Greet name="core" /><i>!</i></> as DocumentFragment;

        assert.ok(frag instanceof DocumentFragment);
        assert.equal(frag.childNodes.length, 2);
        assert.equal(frag.textContent, 'hello core!');
        assert.ok(typeof Fragment === 'function');
    },

    'unmount: runs cleanups and unbinds Signals, then removes the node'() {
        const text = new Signal('a');
        const span = <span>{text}</span> as HTMLElement;
        const el = <div>{span}</div> as HTMLElement;
        const bound = span.firstChild!; // the text node bound to `text`
        let cleaned = 0;

        onCleanup(el, () => cleaned++);
        document.body.append(el);
        unmount(el);
        text.set('b');

        assert.equal(cleaned, 1);
        assert.equal(el.isConnected, false);
        assert.equal(bound.textContent, 'a'); // unbound: did not follow the set
        assert.equal(span.parentNode, null); // unmount detaches the whole subtree
    },
};
