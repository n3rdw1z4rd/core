// smoke-ui components: windows (moved from smoke-ui-components' vitest tests)
import { assert, type TestSuite } from './assert';
import { fromSpec, groupOf, HOST, moveWindow, resizeWindow, resolve, validate, type DockState } from '../smoke-ui/components/docks/windows';

const host = { x: 0, y: 0, width: 1000, height: 600 };
/** the voxel editor's: Palette on the left; Scene top right, Model under it, View under that */
const editor = (): DockState[] => [
    fromSpec({ id: 'palette', width: 220, left: HOST, top: HOST }),
    fromSpec({ id: 'scene', width: 260, right: HOST, top: HOST }),
    fromSpec({ id: 'model', width: 260, right: HOST, below: 'scene' }),
    fromSpec({ id: 'view', width: 260, right: HOST, below: 'model' }),
];
const heights: Record<string, number> = { palette: 400, scene: 90, model: 200, view: 150 };
const natural = (id: string) => heights[id];

export const windowsTests: TestSuite = {
    'resolve: puts snapped windows where their snaps say, as tall as their content'() {
        const r = resolve(editor(), host, natural);
        assert.deepEqual(r.get('palette'), { x: 0, y: 0, width: 220, height: 400 });
        assert.deepEqual(r.get('scene'), { x: 740, y: 0, width: 260, height: 90 });
        assert.deepEqual(r.get('model'), { x: 740, y: 90, width: 260, height: 200 });
        assert.deepEqual(r.get('view'), { x: 740, y: 290, width: 260, height: 150 });
    },

    'resolve: keeps right-snapped windows on the right as the host widens'() {
        const r = resolve(editor(), { ...host, width: 1400 }, natural);
        assert.equal(r.get('view')!.x, 1140);
    },

    'resolve: moves the windows under one up when it rolls up'() {
        const docks = editor();
        docks[1].collapsed = true;
        const r = resolve(docks, host, natural);
        assert.equal(r.get('scene')!.height, 26);
        assert.equal(r.get('model')!.y, 26);
        assert.equal(r.get('view')!.y, 226);
    },

    'resolve: caps a window at its own height, and keeps free windows inside the host'() {
        const docks = [{ ...fromSpec({ id: 'a', width: 300, height: 120 }), x: 900, y: 590 }];
        assert.deepEqual(resolve(docks, host, () => 500).get('a'), { x: 700, y: 574, width: 300, height: 26 });
        assert.equal(resolve([{ ...docks[0], y: 10 }], host, () => 500).get('a')!.height, 120);
    },

    'resolve: stacked windows that would run past the bottom share the room, tallest first'() {
        const tall: Record<string, number> = { palette: 400, scene: 450, model: 180, view: 110 };
        const short = { ...host, height: 600 };
        const r = resolve(editor(), short, (id) => tall[id]);
        // 450 + 180 + 110 = 740 > 600: Scene gives 140 and the others keep theirs
        assert.deepEqual(r.get('scene'), { x: 740, y: 0, width: 260, height: 310 });
        assert.deepEqual(r.get('model'), { x: 740, y: 310, width: 260, height: 180 });
        assert.deepEqual(r.get('view'), { x: 740, y: 490, width: 260, height: 110 });
        // shorter still: Scene and Model come down to one level
        const r2 = resolve(editor(), { ...host, height: 400 }, (id) => tall[id]);
        assert.equal(r2.get('view')!.height, 110);
        assert.equal(r2.get('scene')!.height, 145);
        assert.equal(r2.get('model')!.height, 145);
        assert.equal(r2.get('view')!.y + r2.get('view')!.height, 400);
    },

    'resolve: a stack with no room for every window at its least keeps each at its least'() {
        const r = resolve(editor(), { ...host, height: 150 }, () => 300);
        assert.equal(r.get('scene')!.height, 66);
        assert.equal(r.get('model')!.y, 66);
        assert.equal(r.get('view')!.y, 124);
    },

    'resolve: a stack that fits is left as tall as its content'() {
        const r = resolve(editor(), host, natural);
        assert.equal(r.get('view')!.height, 150);
    },

    'resolve: frees a snap to a window round in a loop'() {
        const a: DockState = { ...fromSpec({ id: 'a', width: 200, below: 'b' }), x: 5, y: 7 };
        const b: DockState = { ...fromSpec({ id: 'b', width: 200, below: 'a' }), x: 300, y: 9 };
        const r = resolve([a, b], host, () => 50);
        // (one of them free where it was, the other under it)
        assert.deepEqual([r.get('a')!.y, r.get('b')!.y], [59, 9]);
    },

    'groupOf: takes along windows held only by the one moved'() {
        const docks = editor();
        // Model and View are held by the screen's right edge too: they stay
        assert.deepEqual([...groupOf(docks, 'scene')], ['scene']);
        // free on x, under Scene: it comes along, and what hangs off it
        docks[2].snapX = undefined;
        docks[3].snapX = { to: 'model', mine: 'left', theirs: 'left' };
        assert.deepEqual([...groupOf(docks, 'scene')].sort(), ['model', 'scene', 'view']);
    },

    'moveWindow: moves freely, and lets go of the windows that stay'() {
        const docks = editor();
        const rects = resolve(docks, host, natural);
        const { docks: moved, guides } = moveWindow(docks, rects, host, 'scene', -300, 200);
        const scene = moved.find((d) => d.id === 'scene')!;
        assert.deepEqual([scene.x, scene.y, scene.snapX, scene.snapY], [440, 200, undefined, undefined]);
        assert.deepEqual(guides, []);
        // Model stays where it was, free on y now, still on the right edge
        const model = moved.find((d) => d.id === 'model')!;
        assert.deepEqual([model.y, model.snapY, model.snapX?.to], [90, undefined, HOST]);
        assert.deepEqual(resolve(moved, host, natural).get('model'), rects.get('model'));
    },

    'moveWindow: snaps edges near the screen or another window, and shows the line'() {
        const docks = editor();
        const rects = resolve(docks, host, natural);
        // the palette dragged to just short of Scene's left side, level with Model
        const { docks: moved, guides } = moveWindow(docks, rects, host, 'palette', 514, 94);
        const p = moved.find((d) => d.id === 'palette')!;
        assert.deepEqual(p.snapX, { to: 'scene', mine: 'right', theirs: 'left' });
        // (Scene's bottom and Model's top are the same line: the first found)
        assert.deepEqual(p.snapY, { to: 'scene', mine: 'top', theirs: 'bottom' });
        assert.deepEqual(guides, [{ axis: 'x', at: 740 }, { axis: 'y', at: 90 }]);
        assert.matchObject(resolve(moved, host, natural).get('palette'), { x: 520, y: 90 });
    },

    'moveWindow: carries the windows held only by it'() {
        const docks = editor();
        docks[2].snapX = { to: 'scene', mine: 'left', theirs: 'left' };
        const rects = resolve(docks, host, natural);
        const { docks: moved } = moveWindow(docks, rects, host, 'scene', -400, 100);
        const after = resolve(moved, host, natural);
        assert.matchObject(after.get('model'), { x: 340, y: 190 });
        // View is held by the right edge: it stays, let go of Model
        assert.deepEqual(after.get('view'), rects.get('view'));
    },

    'resizeWindow: drags any edge, letting go of a snap on that edge and snapping to near ones'() {
        const docks = editor();
        const rects = resolve(docks, host, natural);
        let { docks: d } = resizeWindow(docks, rects, host, 'palette', { right: true }, 80, 0);
        assert.equal(resolve(d, host, natural).get('palette')!.width, 300);
        // Scene's left edge, dragged left: its right stays on the screen's edge
        ({ docks: d } = resizeWindow(docks, rects, host, 'scene', { left: true }, -100, 0));
        assert.matchObject(resolve(d, host, natural).get('scene'), { x: 640, width: 360 });
        // Palette's right edge, dragged near Scene's left: it snaps there
        ({ docks: d } = resizeWindow(docks, rects, host, 'palette', { right: true }, 515, 0));
        assert.equal(resolve(d, host, natural).get('palette')!.width, 740);
    },

    'resizeWindow: stops at the content going down, and the windows under it follow'() {
        const docks = editor();
        const rects = resolve(docks, host, natural);
        let { docks: d } = resizeWindow(docks, rects, host, 'model', { bottom: true }, 0, -60);
        let r = resolve(d, host, natural);
        assert.deepEqual([r.get('model')!.height, r.get('view')!.y], [140, 230]);
        ({ docks: d } = resizeWindow(d, r, host, 'model', { bottom: true }, 0, 300));
        r = resolve(d, host, natural);
        assert.deepEqual([r.get('model')!.height, r.get('view')!.y], [200, 290]);
    },

    'resizeWindow: makes a window snapped beside the dragged edge give way'() {
        const docks = [
            fromSpec({ id: 'a', width: 200, left: HOST, top: HOST }),
            fromSpec({ id: 'b', width: 300, rightOf: 'a', top: HOST }),
        ];
        const rects = resolve(docks, host, () => 100);
        const { docks: d } = resizeWindow(docks, rects, host, 'a', { right: true }, 50, 0);
        assert.matchObject(resolve(d, host, () => 100).get('b'), { x: 250, width: 250 });
    },

    'validate: takes a good saved layout and refuses broken ones'() {
        const ids = ['palette', 'scene', 'model', 'view'];
        assert.deepEqual(validate(JSON.parse(JSON.stringify(editor())), ids), editor());
        assert.equal(validate(editor().slice(1), ids), null);
        const bad = editor(); bad[2].snapY = { to: 'nobody', mine: 'top', theirs: 'bottom' };
        assert.equal(validate(bad, ids), null);
        const wrongAxis = editor(); wrongAxis[2].snapY = { to: 'scene', mine: 'left', theirs: 'left' };
        assert.equal(validate(wrongAxis, ids), null);
    },
};
