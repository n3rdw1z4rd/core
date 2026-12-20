import { assert, type TestSuite } from './assert';
import {
    codeToGraph, compileScript, graphOfScript, graphToCode, graphToScript, joinScript, newProject, Runtime, SCRIPT_TEMPLATE,
    splitScript, GraphConversionError, visualRegistry,
} from '../engine';
import { addNode, connect, createGraph } from '../graph';

const types = (g: ReturnType<typeof createGraph>) => g.nodes.map((n) => n.type).sort();

/** runs a script's update on an entity once, with dt 0.5, and returns the entity and component */
async function runOnce(source: string, data: Record<string, unknown> = {}, input: Record<string, number> = {}) {
    const rt = new Runtime();
    const kind = await compileScript(rt, 'Thing', source);
    rt.define(kind);
    rt.input = {
        isActionPressed: (a: string) => (input[a] ?? 0) > 0,
        isActionJustPressed: (a: string) => (input[a] ?? 0) > 0,
        isActionJustReleased: () => false,
        getActionStrength: (a: string) => input[a] ?? 0,
        update() {},
    } as any;
    const e = rt.world.create('e');
    const self = rt.world.addComponent(e, 'Thing', data) as Record<string, any>;
    rt.update(0.5);
    rt.dispose();
    return { e, self };
}

export const visualTests: TestSuite = {
    'graph view: a graph becomes readable code'() {
        const reg = visualRegistry(['jump']);
        const g = createGraph();
        const speed = addNode(g, reg.get('field/number')!, [0, 0], { name: 'speed', default: 2 });
        const time = addNode(g, reg.get('game/time')!, [0, 100]);
        const mul = addNode(g, reg.get('math/math')!, [200, 0], { op: '×' });
        const jump = addNode(g, reg.get('game/input')!, [0, 200], { action: 'jump' });
        const turn = addNode(g, reg.get('do/transform')!, [400, 0], { part: 'rotation', axis: 'y', mode: 'add' });
        connect(g, reg, { node: speed.id, port: 'value' }, { node: mul.id, port: 'a' });
        connect(g, reg, { node: time.id, port: 'frame time' }, { node: mul.id, port: 'b' });
        connect(g, reg, { node: mul.id, port: 'result' }, { node: turn.id, port: 'value' });
        connect(g, reg, { node: jump.id, port: 'held' }, { node: turn.id, port: 'when' });
        const code = graphToCode(g);
        assert.ok(code.includes("speed: { type: 'number', default: 2, step: 0.1 },"), code);
        assert.ok(code.includes("if (!!ctx.input?.isActionPressed('jump')) entity.rotation.y += self.speed * ctx.dt;"), code);
    },

    async 'graph view: the code a graph makes runs'() {
        const reg = visualRegistry(['jump']);
        const g = createGraph();
        const speed = addNode(g, reg.get('field/number')!, [0, 0], { name: 'speed', default: 2 });
        const time = addNode(g, reg.get('game/time')!, [0, 100]);
        const mul = addNode(g, reg.get('math/math')!, [200, 0], { op: '×' });
        const jump = addNode(g, reg.get('game/input')!, [0, 200], { action: 'jump' });
        const turn = addNode(g, reg.get('do/transform')!, [400, 0], { part: 'rotation', axis: 'y', mode: 'add' });
        const lift = addNode(g, reg.get('do/transform')!, [400, 200], { part: 'position', axis: 'y', mode: 'set to', value: 3 });
        connect(g, reg, { node: speed.id, port: 'value' }, { node: mul.id, port: 'a' });
        connect(g, reg, { node: time.id, port: 'frame time' }, { node: mul.id, port: 'b' });
        connect(g, reg, { node: mul.id, port: 'result' }, { node: turn.id, port: 'value' });
        connect(g, reg, { node: jump.id, port: 'held' }, { node: turn.id, port: 'when' });
        const script = graphToScript(g);
        const still = await runOnce(script);
        assert.equal(still.e.rotation.y, 0);
        assert.equal(still.e.position.y, 3);
        assert.equal(still.self.speed, 2);
        const held = await runOnce(script, {}, { jump: 1 });
        assert.equal(held.e.rotation.y, 1);
    },

    'graph view: the graph is kept in the script, and an edit by hand is noticed'() {
        const g = codeToGraph(SCRIPT_TEMPLATE);
        const script = graphToScript(g);
        const split = splitScript(script);
        assert.ok(split.graph && split.current);
        assert.equal(split.graph!.nodes.length, g.nodes.length);
        assert.ok(!split.code.includes('@graph'));
        const kept = graphOfScript(script);
        assert.equal(kept.edited, false);
        assert.equal(kept.graph.nodes[0].pos[0], g.nodes[0].pos[0]);

        const edited = split.code.replace('self.speed * ctx.dt', 'self.speed * ctx.dt * 2') + script.slice(script.lastIndexOf('/* @graph'));
        const again = graphOfScript(edited);
        assert.equal(again.edited, true);
        assert.ok(again.graph.nodes.filter((n) => n.type === 'math/math').length === 2, 'rebuilt from the edited code');

        assert.deepEqual(splitScript('export const fields = {};').graph, null);
        // a "*/" in the graph's text can't end the comment early
        const sneaky = createGraph();
        addNode(sneaky, visualRegistry().get('value/text')!, [0, 0], { text: 'a */ b' });
        assert.ok(splitScript(joinScript('// x\n', sneaky)).current);
    },

    async 'graph view: the starters (Spin, New component) open as graphs and run the same'() {
        const spin = newProject('x')['components/Spin.js'];
        for (const source of [spin, SCRIPT_TEMPLATE]) {
            const g = codeToGraph(source);
            const remade = graphToScript(g);
            for (const axis of ['x', 'y', 'z']) {
                const data = source === spin ? { speed: 2, axis } : { speed: 2 };
                const a = await runOnce(source, data);
                const b = await runOnce(remade, data);
                assert.deepEqual(b.e.rotation.toArray(), a.e.rotation.toArray());
                if (source !== spin) break;
            }
        }
        const g = codeToGraph(spin);
        assert.deepEqual(types(g).filter((t) => t.startsWith('field/')), ['field/choice', 'field/number']);
        assert.equal(g.nodes.filter((n) => n.type === 'do/transform').length, 3);
        assert.equal(g.meta?.description, 'Turns the entity around an axis.');
    },

    'graph view: code → graph understands its subset'() {
        const g = codeToGraph(`
            export const fields = { on: { type: 'boolean', default: true }, height: { type: 'number', default: 1, min: 0, max: 5, step: 0.5 } };
            export function update(e, s, c) {
                const bob = Math.sin(c.time * 2) * s.height;
                if (s.on && c.input?.getActionStrength('lift') > 0.5) {
                    e.position.y = bob;
                } else {
                    e.position.y = -bob;
                }
                s.height *= 0.99;
                e.scale.x = s.on ? 2 : 1;
            }`, ['lift']);
        const t = types(g);
        for (const want of ['field/toggle', 'field/number', 'game/time', 'game/input', 'math/function', 'logic/compare', 'logic/and-or', 'logic/not', 'logic/pick', 'do/field']) {
            assert.ok(t.includes(want), `has ${want}: ${t.join(', ')}`);
        }
        const height = g.nodes.find((n) => n.type === 'field/number')!;
        assert.equal(height.values.min, '0');
        assert.equal(height.values.max, '5');
        // actions are laid out top to bottom in the code's order
        const acts = g.nodes.filter((n) => n.type.startsWith('do/')).sort((a, b) => a.pos[1] - b.pos[1]);
        assert.deepEqual(acts.map((n) => `${n.values.part ?? n.values.name}.${n.values.axis ?? ''}:${n.values.mode}`), ['position.y:set to', 'position.y:set to', 'height.:multiply by', 'scale.x:set to']);
    },

    'graph view: code it can\'t show is refused, saying what and where'() {
        const cases: [string, RegExp][] = [
            ['export function update(entity, self, ctx) {\n    for (let i = 0; i < 3; i++) {}\n}', /line 2: "for" can't be shown/],
            ['export function start(entity, self, ctx) {}', /the start hook/],
            ['export const fields = {};\nexport function update(entity, self, ctx) { entity.rotation[self.axis] += 1; }', /\[…\] has no node/],
            ['export function update(entity, self, ctx) { self.missing = 1; }', /isn't one of the fields/],
            ['import x from "y";', /can't be shown/],
            ['export function update(entity, self, ctx) { console.log(1); }', /line 1: "console" can.t be shown/],
            ['export const fields = { c: { type: "color", default: "#fff" } };', /color: the graph has number/],
        ];
        for (const [code, want] of cases) {
            let message = '';
            try { codeToGraph(code); } catch (e) { assert.ok(e instanceof GraphConversionError); message = (e as Error).message; }
            assert.ok(want.test(message), `${JSON.stringify(code)} → ${message}`);
        }
    },

    async 'graph view: code → graph → code keeps what the code does'() {
        const source = `
            export const fields = { speed: { type: 'number', default: 3, step: 0.1 }, mode: { type: 'enum', options: ['up', 'down'], default: 'down' } };
            export function update(entity, self, ctx) {
                const v = self.mode === 'up' ? self.speed : -self.speed;
                entity.position.y += v * ctx.dt;
                entity.position.x = Math.max(entity.position.y, 1) % 4;
                if (!(entity.position.y > 100)) self.speed += 1;
            }`;
        const a = await runOnce(source, { mode: 'up' });
        const b = await runOnce(graphToScript(codeToGraph(source)), { mode: 'up' });
        assert.deepEqual(b.e.position.toArray(), a.e.position.toArray());
        assert.equal(b.self.speed, a.self.speed);
        // and once more round: the code settles
        const once = graphToCode(codeToGraph(source));
        assert.equal(graphToCode(codeToGraph(once)), once);
    },

    async 'graph view: physics nodes (velocity, ray, touching, push) make code that runs and reads back'() {
        const reg = visualRegistry(['jump']);
        const g = createGraph();
        const jump = addNode(g, reg.get('game/input')!, [0, 0], { action: 'jump' });
        const ray = addNode(g, reg.get('game/ray')!, [0, 100], { direction: 'down', distance: 0.6 });
        const both = addNode(g, reg.get('logic/and-or')!, [200, 0], { op: 'and' });
        const push = addNode(g, reg.get('do/push')!, [400, 0], { y: 5 });
        connect(g, reg, { node: jump.id, port: 'pressed' }, { node: both.id, port: 'a' });
        connect(g, reg, { node: ray.id, port: 'hit' }, { node: both.id, port: 'b' });
        connect(g, reg, { node: both.id, port: 'result' }, { node: push.id, port: 'when' });
        const vel = addNode(g, reg.get('game/velocity')!, [0, 200]);
        const touching = addNode(g, reg.get('game/touching')!, [0, 300]);
        const speed = addNode(g, reg.get('field/number')!, [0, 400], { name: 'fall', default: 0 });
        const setFall = addNode(g, reg.get('do/field')!, [400, 200], { name: 'fall', mode: 'set to' });
        connect(g, reg, { node: vel.id, port: 'y' }, { node: setFall.id, port: 'value' });
        const far = addNode(g, reg.get('do/field')!, [400, 300], { name: 'fall', mode: 'add' });
        connect(g, reg, { node: ray.id, port: 'how far' }, { node: far.id, port: 'value' });
        connect(g, reg, { node: touching.id, port: 'touching' }, { node: far.id, port: 'when' });
        void speed;

        const code = graphToCode(g);
        assert.ok(code.includes("if (!!ctx.input?.isActionJustPressed('jump') && !!ctx.physics.raycast(entity.position, { x: 0, y: -1, z: 0 }, 0.6, { exclude: entity })) ctx.physics.applyImpulse(entity, { x: 0, y: 5, z: 0 });"), code);
        assert.ok(code.includes('self.fall = ctx.physics.velocity(entity).y;'), code);
        assert.ok(code.includes('if (!!ctx.physics.touching(entity).length) self.fall += ('), code);

        // it runs (in edit mode physics does nothing: no hit, velocity 0)
        const rt = new Runtime();
        const { defineBuiltins } = await import('../engine');
        defineBuiltins(rt);
        await rt.defineScript('Jumper', code);
        const e = rt.world.create('e');
        rt.world.addComponent(e, 'Jumper');
        rt.update(1 / 60);
        assert.equal((e.userData.components.Jumper as any).fall, 0);
        rt.dispose();

        // and reads back as the same graph's code
        const back = codeToGraph(code, ['jump']);
        assert.equal(graphToCode(back), code);
        assert.deepEqual(types(back).filter((t) => t.startsWith('game/') || t === 'do/push'), ['do/push', 'game/input', 'game/ray', 'game/ray', 'game/touching', 'game/velocity']);
        // what physics can't show
        let refused = '';
        try { codeToGraph('export function update(entity, self, ctx) { ctx.physics.applyForce(entity, { x: 1 }); }'); } catch (e) { refused = (e as Error).message; }
        assert.ok(refused.includes('applyForce'), refused);
        refused = '';
        try { codeToGraph('export function update(entity, self, ctx) { if (ctx.physics.raycast(entity.position, { x: 1, y: 1, z: 0 }, 2)) entity.position.y = 0; }'); } catch (e) { refused = (e as Error).message; }
        assert.ok(refused.includes('direction'), refused);
    },
};
