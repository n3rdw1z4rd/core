import { Color, Mesh, PerspectiveCamera, OrthographicCamera, Scene, SphereGeometry, BoxGeometry, type Light } from 'three';
import { assert, type TestSuite } from './assert';
import { defineComponent } from '../three/schema';
import type { ThreeEntity } from '../three/ecs';
import {
    Runtime, defineBuiltins, activeCamera, meshOf, ScriptError, compileScript, loadProject, memorySource, newProject,
    parseProject, PROJECT_FORMAT, type ComponentKind, type RuntimeError,
} from '../engine';

/** A kind that records its hook calls. */
function recorder(runtime: Runtime, name: string, log: string[]): ComponentKind {
    return runtime.define({
        type: defineComponent(name, { n: { type: 'number', default: 0 } }, null),
        origin: 'builtin',
        start: (e) => log.push(`start ${name} ${e.name}`),
        update: (_e, self) => { self.n++; },
        stop: (e) => log.push(`stop ${name} ${e.name}`),
    });
}

const childMeshes = (e: ThreeEntity) => e.children.filter((c) => c instanceof Mesh);

export const engineTests: TestSuite = {
    'runtime: every component runs in edit mode; with animate off, its updates wait for play'() {
        const log: string[] = [];
        const rt = new Runtime();
        const kind = recorder(rt, 'Bob', log);
        assert.equal(kind.type.schema.fields.animate.type, 'boolean');
        const e = rt.world.create('e');
        const bob = rt.world.addComponent(e, 'Bob') as { n: number; animate: boolean };
        const still = rt.world.addComponent(rt.world.create('f'), 'Bob', { animate: false }) as { n: number; animate: boolean };
        assert.equal(bob.animate, true);
        assert.equal(still.animate, false);
        assert.deepEqual(log, ['start Bob e', 'start Bob f']);

        rt.update(0.1);
        assert.equal(bob.n, 1);
        assert.equal(still.n, 0);
        assert.ok(rt.animates(e, 'Bob'));

        // a mode change restarts everything, then every update runs
        log.length = 0;
        rt.setMode('play');
        assert.deepEqual(log, ['stop Bob e', 'stop Bob f', 'start Bob e', 'start Bob f']);
        rt.update(0.1);
        assert.equal(bob.n, 2);
        assert.equal(still.n, 1);

        rt.setMode('edit');
        rt.update(0.1);
        assert.equal(bob.n, 3);
        assert.equal(still.n, 1);
        assert.ok(rt.isRunning(e, 'Bob'));

        // animate is saved with the scene
        const saved = rt.world.serialize().entities.find((d) => d.name === 'f')!;
        assert.deepEqual(saved.components.Bob, { n: 1, animate: false });
    },

    'runtime: components start and stop as components and entities come and go'() {
        const log: string[] = [];
        const rt = new Runtime();
        recorder(rt, 'Bob', log);
        const parent = rt.world.create('parent');
        const child = rt.world.create('child', parent);
        rt.world.addComponent(parent, 'Bob');
        rt.world.addComponent(child, 'Bob');
        rt.world.addComponent(child, 'Bob'); // replaced: the old one stops, the new one starts
        assert.deepEqual(log, ['start Bob parent', 'start Bob child', 'stop Bob child', 'start Bob child']);

        log.length = 0;
        rt.world.removeComponent(parent, 'Bob');
        assert.deepEqual(log, ['stop Bob parent']);

        log.length = 0;
        rt.world.addComponent(parent, 'Bob');
        rt.world.remove(parent); // takes the child with it
        assert.deepEqual(log.sort(), ['start Bob parent', 'stop Bob child', 'stop Bob parent']);

        // an entity made off-world, then added, starts when it's added
        log.length = 0;
        const loose = rt.world.create('loose');
        rt.world.remove(loose);
        rt.world.addComponent(loose, 'Bob');
        assert.deepEqual(log, []);
        rt.world.add(loose);
        assert.deepEqual(log, ['start Bob loose']);
    },

    'runtime: fixed updates run at the fixed step, catch-up is capped, time scale and pause'() {
        const rt = new Runtime({ fixedStep: 0.1 });
        let fixed = 0;
        let updates = 0;
        let lastDt = -1;
        rt.define({
            type: defineComponent('Phys', {}, null),
            origin: 'builtin',
            fixedUpdate: (_e, _s, ctx) => { fixed++; assert.equal(ctx.dt, 0.1); },
            update: (_e, _s, ctx) => { updates++; lastDt = ctx.dt; },
        });
        rt.world.addComponent(rt.world.create('p'), 'Phys');

        rt.update(0.25);
        assert.equal(fixed, 2);
        rt.update(0.05); // 0.05 left over + 0.05
        assert.equal(fixed, 3);
        rt.update(10); // capped at maxFixedSteps
        assert.equal(fixed, 3 + rt.maxFixedSteps);

        rt.timeScale = 0.5;
        rt.update(0.2);
        assert.equal(lastDt, 0.1);
        rt.paused = true;
        const before = updates;
        rt.update(0.2);
        assert.equal(updates, before);
        assert.equal(rt.frame, 4);
    },

    'runtime: systems run in edit mode unless animate is false'() {
        const rt = new Runtime();
        const seen: string[] = [];
        rt.addSystem({ update: () => seen.push('always') }); // default: animate
        rt.addSystem({ animate: false, update: () => seen.push('play') });
        rt.update(0.1);
        rt.setMode('play');
        rt.update(0.1);
        assert.deepEqual(seen, ['always', 'always', 'play']);
    },

    'runtime: animate is the runtime\'s own field'() {
        const rt = new Runtime();
        let threw = false;
        try { rt.define({ type: defineComponent('Own', { animate: { type: 'boolean' } }, null), origin: 'builtin' }); } catch { threw = true; }
        assert.ok(threw, 'a type with its own animate field is refused');
        // defining a kind again with the same type keeps its components
        const type = defineComponent('Same', { v: { type: 'number', default: 1 } }, null);
        rt.define({ type, origin: 'builtin' });
        const c = rt.world.addComponent(rt.world.create('e'), 'Same');
        rt.define({ type, origin: 'builtin' });
        assert.ok(rt.world.query('Same')[0].userData.components.Same === c);
    },

    'runtime: a hook that throws stops that one component, reports once, and gets another chance on a mode change'() {
        const rt = new Runtime();
        const errors: RuntimeError[] = [];
        rt.on('error', (e) => errors.push(e));
        let good = 0;
        rt.define({
            type: defineComponent('Flaky', { bad: { type: 'boolean', default: false } }, null),
            origin: 'builtin',
            update: (_e, self) => {
                if (self.bad) throw new Error('boom');
                good++;
            },
        });
        const a = rt.world.create('a');
        const b = rt.world.create('b');
        rt.world.addComponent(a, 'Flaky', { bad: true });
        rt.world.addComponent(b, 'Flaky');
        rt.update(0.1);
        rt.update(0.1);
        assert.equal(errors.length, 1);
        assert.equal(errors[0].entity, a);
        assert.equal(errors[0].hook, 'update');
        assert.equal(good, 2);

        rt.setMode('play');
        rt.update(0.1);
        assert.equal(errors.length, 2);
    },

    'runtime: world.changed reaches the changed hook of running components'() {
        const rt = new Runtime();
        const seen: (string | undefined)[] = [];
        rt.define({
            type: defineComponent('Watch', { x: { type: 'number' } }, null),
            origin: 'builtin',
            changed: (_e, _s, _c, field) => seen.push(field),
        });
        const e = rt.world.create('e');
        rt.world.addComponent(e, 'Watch');
        rt.world.changed(e, 'Watch', 'x');
        rt.world.changed(e); // the entity itself: every component hears it, with no field
        assert.deepEqual(seen, ['x', undefined]);
    },

    async 'scripts: fields and hooks come from the module'() {
        const rt = new Runtime();
        const kind = await rt.defineScript('Spin', `
            export const description = 'turns';
            export const fields = { speed: { type: 'number', default: 2 }, axis: { type: 'enum', options: ['x', 'y'], default: 'y' } };
            export function update(entity, self, ctx) { entity.rotation[self.axis] += self.speed * ctx.dt; }
            export function start(entity, self, ctx) { entity.userData.v = new ctx.three.Vector3(1, 2, 3); }
        `);
        assert.equal(kind.origin, 'script');
        assert.equal(kind.description, 'turns');
        assert.deepEqual(Object.keys(kind.type.schema.fields), ['speed', 'axis', 'animate']);
        assert.ok(rt.registry.get('Spin') === kind.type);

        const e = rt.world.create('e');
        rt.world.addComponent(e, 'Spin');
        rt.update(0.5);
        assert.ok(Math.abs(e.rotation.y - 1) < 1e-9);
        assert.equal(e.userData.v.y, 2);
    },

    async 'scripts: bad modules are refused with a ScriptError'() {
        const rt = new Runtime();
        defineBuiltins(rt);
        const refused = async (name: string, source: string, match: RegExp) => {
            let error: unknown;
            try { await compileScript(rt, name, source); } catch (e) { error = e; }
            assert.ok(error instanceof ScriptError, `${name}: expected a ScriptError`);
            assert.ok(match.test((error as Error).message), `${name}: "${(error as Error).message}"`);
        };
        await refused('Syntax', 'export const = 1', /Syntax/);
        await refused('Animate', `export const fields = { animate: { type: 'boolean' } }`, /"animate"/);
        await refused('Field', `export const fields = { a: { type: 'nope' } }`, /field "a"/);
        await refused('Enum', `export const fields = { a: { type: 'enum' } }`, /options/);
        await refused('Hook', `export const update = 3`, /"update" must be a function/);
        await refused('Mesh', ``, /builtin component already has this name/);
        await refused('9lives', ``, /identifier/);
        await refused('Throws', `throw new Error('at load')`, /at load/);
    },

    async 'scripts: redefining a script rebuilds its components and keeps their values'() {
        const rt = new Runtime();
        const log: string[] = [];
        (globalThis as any).__engineLog = log;
        await rt.defineScript('Mover', `
            export const fields = { speed: { type: 'number', default: 1 }, old: { type: 'string', default: 'x' } };
            export function start() { globalThis.__engineLog.push('start v1'); }
            export function stop() { globalThis.__engineLog.push('stop v1'); }
        `);
        const e = rt.world.create('e');
        rt.world.addComponent(e, 'Mover', { speed: 7 });

        // a broken edit leaves the running version alone
        let failed = false;
        try { await rt.defineScript('Mover', 'export const = '); } catch { failed = true; }
        assert.ok(failed);
        assert.ok(rt.isRunning(e, 'Mover'));

        await rt.defineScript('Mover', `
            export const fields = { speed: { type: 'number', default: 1 }, added: { type: 'boolean', default: true } };
            export function start() { globalThis.__engineLog.push('start v2'); }
        `);
        assert.deepEqual(log, ['start v1', 'stop v1', 'start v2']);
        assert.deepEqual({ ...e.userData.components.Mover }, { speed: 7, added: true, animate: true });
        delete (globalThis as any).__engineLog;
    },

    async 'scripts: components loaded before their script was defined become real components'() {
        const rt = new Runtime();
        const e = rt.world.create('e');
        rt.world.load({ format: 'n3rdw1z4rd.scene', version: 1, entities: [{ uuid: 'u1', name: 'saved', parent: null, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], components: { Late: { v: 5 } } }] });
        assert.ok(!rt.world.has(e));
        await rt.defineScript('Late', `
            export const fields = { v: { type: 'number', default: 1 }, w: { type: 'number', default: 2 } };
            export function update(entity, self) { self.v++; }
        `);
        const saved = rt.world.get('u1')!;
        rt.update(0.1);
        assert.deepEqual({ ...saved.userData.components.Late }, { v: 6, w: 2, animate: true });
    },

    'built-ins: Mesh makes a child mesh, follows edits, and leaves nothing behind'() {
        const rt = new Runtime();
        defineBuiltins(rt);
        const e = rt.world.create('cube');
        const m = rt.world.addComponent(e, 'Mesh') as any;
        assert.equal(childMeshes(e).length, 1);
        assert.ok(meshOf(m)!.geometry instanceof BoxGeometry);

        m.shape = 'sphere';
        m.color = '#ff0000';
        rt.world.changed(e, 'Mesh', 'shape');
        assert.ok(meshOf(m)!.geometry instanceof SphereGeometry);
        assert.equal(((meshOf(m)!.material as any).color as Color).getHexString(), 'ff0000');

        // the mesh is not an entity: it isn't saved
        const doc = rt.world.serialize();
        assert.equal(doc.entities.length, 1);

        rt.world.removeComponent(e, 'Mesh');
        assert.equal(childMeshes(e).length, 0);
        assert.equal(meshOf(m), undefined);
    },

    'built-ins: Light switches kind, Camera picks the primary one and fits the aspect'() {
        const rt = new Runtime();
        defineBuiltins(rt);
        const lamp = rt.world.create('lamp');
        const l = rt.world.addComponent(lamp, 'Light') as any;
        assert.equal((lamp.children[0] as Light).type, 'DirectionalLight');
        l.kind = 'point';
        rt.world.changed(lamp, 'Light', 'kind');
        assert.equal(lamp.children.length, 1);
        assert.equal((lamp.children[0] as Light).type, 'PointLight');

        assert.equal(activeCamera(rt), null);
        const a = rt.world.create('a');
        const b = rt.world.create('b');
        rt.world.addComponent(a, 'Camera', { primary: false });
        rt.world.addComponent(b, 'Camera', { projection: 'orthographic', size: 4 });
        const cam = activeCamera(rt, 2) as OrthographicCamera;
        assert.ok(cam instanceof OrthographicCamera);
        assert.equal(cam.parent, b);
        assert.equal(cam.top, 2);
        assert.equal(cam.right, 4);

        rt.world.removeComponent(b, 'Camera');
        const fallback = activeCamera(rt, 1.5) as PerspectiveCamera;
        assert.equal(fallback.parent, a);
        assert.equal(fallback.aspect, 1.5);
    },

    async 'projects: a new project loads, its script runs in edit mode, settings apply'() {
        const rt = new Runtime();
        defineBuiltins(rt);
        const project = await loadProject(rt, memorySource(newProject('Test')));
        assert.equal(project.doc.name, 'Test');
        assert.deepEqual(project.errors, []);
        assert.equal(rt.world.size, 5);
        assert.equal(((rt.world.root as Scene).background as Color).getHexString(), '1d2330');

        const cube = rt.world.findByName('Cube')[0];
        rt.update(0.5);
        assert.ok(cube.rotation.y > 0.4, 'Spin animates: it turns in edit mode');
        assert.ok(activeCamera(rt) !== null);
    },

    async 'projects: a broken script is listed, and the rest still loads'() {
        const files = newProject('Broken');
        files['components/Spin.js'] = 'export const = ';
        const rt = new Runtime();
        defineBuiltins(rt);
        const project = await loadProject(rt, memorySource(files));
        assert.equal(project.errors.length, 1);
        assert.equal(project.errors[0].component, 'Spin');
        assert.equal(rt.world.size, 5);
        // its component is kept as saved, so saving the scene doesn't lose it
        const saved = rt.world.serialize().entities.find((d) => d.name === 'Cube')!;
        assert.deepEqual(saved.components.Spin, { speed: 1, axis: 'y' });
    },

    'projects: parseProject checks the format and fills in settings'() {
        let threw = false;
        try { parseProject('{"format":"other"}'); } catch { threw = true; }
        assert.ok(threw);
        const doc = parseProject(JSON.stringify({ format: PROJECT_FORMAT, version: 1, name: 'x', startScene: 's' }));
        assert.deepEqual(doc.components, []);
        assert.equal(doc.settings.shadows, true);
    },
};
