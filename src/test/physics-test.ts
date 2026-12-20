import { assert, type TestSuite } from './assert';
import type { ThreeEntity } from '../three/ecs';
import { Runtime, defineBuiltins, loadRapier, physicsOf, parseProject, applySettings, PROJECT_FORMAT } from '../engine';

const STEP = 1 / 60;

/** A runtime with the built-ins and Rapier loaded. */
async function physicsRuntime(): Promise<Runtime> {
    await loadRapier();
    const rt = new Runtime({ fixedStep: STEP });
    defineBuiltins(rt);
    await physicsOf(rt)!.load();
    return rt;
}

function run(rt: Runtime, seconds: number): void {
    const n = Math.round(seconds / STEP);
    for (let i = 0; i < n; i++) rt.update(STEP);
}

/** A 20×1×20 fixed floor with its top at y = 0. */
function floor(rt: Runtime): ThreeEntity {
    const f = rt.world.create('floor');
    f.position.y = -0.5;
    rt.world.addComponent(f, 'Collider', { size: { x: 20, y: 1, z: 20 } });
    return f;
}

function box(rt: Runtime, name: string, y: number, body: Record<string, unknown> = {}, collider: Record<string, unknown> = {}): ThreeEntity {
    const b = rt.world.create(name);
    b.position.y = y;
    rt.world.addComponent(b, 'RigidBody', body);
    rt.world.addComponent(b, 'Collider', collider);
    return b;
}

const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;

function setField(rt: Runtime, e: ThreeEntity, component: string, field: string, value: unknown): void {
    (e.userData.components[component] as Record<string, unknown>)[field] = value;
    rt.world.changed(e, component, field);
}

export const physicsTests: TestSuite = {
    async 'physics: in play mode a dynamic box falls onto a fixed floor and rests on it'() {
        const rt = await physicsRuntime();
        floor(rt);
        const b = box(rt, 'box', 5);
        rt.setMode('play');
        run(rt, 0.5);
        assert.ok(b.position.y < 5 && b.position.y > 0.5, `falling: y = ${b.position.y}`);
        run(rt, 3);
        assert.ok(near(b.position.y, 0.5, 0.02), `resting on the floor: y = ${b.position.y}`);
        rt.dispose();
    },

    async 'physics: nothing moves in edit mode, and stopping play frees the world'() {
        const rt = await physicsRuntime();
        floor(rt);
        const b = box(rt, 'box', 5);
        run(rt, 1);
        assert.equal(b.position.y, 5);
        assert.equal(physicsOf(rt)!.world, null);
        rt.setMode('play');
        run(rt, 0.2);
        assert.ok(physicsOf(rt)!.world !== null, 'a world while playing');
        assert.ok(physicsOf(rt)!.bodyOf(b) !== null, 'the box has a body');
        rt.setMode('edit');
        assert.equal(physicsOf(rt)!.world, null);
        assert.equal(physicsOf(rt)!.bodyOf(b), null);
        rt.dispose();
    },

    async 'physics: gravity comes from the project settings, and gravityScale 0 floats'() {
        const rt = await physicsRuntime();
        const doc = parseProject(JSON.stringify({ format: PROJECT_FORMAT, version: 1, name: 'p', startScene: '', settings: { physics: { gravity: { x: 0, y: 0, z: -9.81 } } } }));
        assert.deepEqual(doc.settings.physics.gravity, { x: 0, y: 0, z: -9.81 });
        applySettings(rt, doc.settings);
        const a = box(rt, 'a', 0);
        const floats = box(rt, 'floats', 0, { gravityScale: 0 });
        floats.position.x = 5;
        rt.setMode('play');
        run(rt, 1);
        assert.ok(a.position.z < -3 && near(a.position.y, 0, 1e-3), `falls along -z: ${a.position.toArray()}`);
        assert.ok(near(floats.position.z, 0, 1e-3), `floats: ${floats.position.toArray()}`);
        // a project without physics settings gets the default
        assert.deepEqual(parseProject(JSON.stringify({ format: PROJECT_FORMAT, version: 1, name: 'p', startScene: '' })).settings.physics.gravity, { x: 0, y: -9.81, z: 0 });
        rt.dispose();
    },

    async 'physics: a kinematic body follows its entity and pushes a dynamic one'() {
        const rt = await physicsRuntime();
        rt.setMode('play');
        const pusher = box(rt, 'pusher', 0, { type: 'kinematic' });
        const pushed = box(rt, 'pushed', 0, { gravityScale: 0 });
        pushed.position.x = 1.5;
        run(rt, 0.1);
        for (let i = 0; i < 60; i++) {
            pusher.position.x += 0.05;
            rt.update(STEP);
        }
        assert.ok(near(physicsOf(rt)!.bodyOf(pusher)!.translation().x, pusher.position.x, 0.06), 'the body is where its entity is');
        assert.ok(pushed.position.x > 2.5, `pushed along: x = ${pushed.position.x}`);
        rt.dispose();
    },

    async 'physics: moving a dynamic body\'s entity moves its body there'() {
        const rt = await physicsRuntime();
        rt.setMode('play');
        const b = box(rt, 'b', 0, { gravityScale: 0 });
        run(rt, 0.1);
        b.position.set(3, 4, 5);
        rt.update(STEP);
        const t = physicsOf(rt)!.bodyOf(b)!.translation();
        assert.ok(near(t.x, 3, 1e-4) && near(t.y, 4, 1e-4) && near(t.z, 5, 1e-4), `body at ${JSON.stringify(t)}`);
        assert.deepEqual(b.position.toArray(), [3, 4, 5]);
        rt.dispose();
    },

    async 'physics: a collider on a child entity is part of its parent\'s body; scale scales colliders'() {
        const rt = await physicsRuntime();
        floor(rt);
        const parent = rt.world.create('parent');
        parent.position.y = 3;
        rt.world.addComponent(parent, 'RigidBody', { lockRotationX: true, lockRotationY: true, lockRotationZ: true });
        const child = rt.world.create('child', parent);
        child.position.y = -1;
        child.scale.set(2, 2, 2);
        rt.world.addComponent(child, 'Collider', {});
        rt.setMode('play');
        run(rt, 3);
        const physics = physicsOf(rt)!;
        assert.equal(physics.colliderOf(child)!.parent(), physics.bodyOf(parent));
        // the child's 2-unit box rests on the floor: its centre at 1, the parent 1 above
        assert.ok(near(parent.position.y, 2, 0.03), `parent at y = ${parent.position.y}`);
        assert.equal(child.position.y, -1);
        rt.dispose();
    },

    async 'physics: mass is shared by the body\'s colliders; changing fields while playing applies them'() {
        const rt = await physicsRuntime();
        const b = box(rt, 'b', 0, { mass: 4, gravityScale: 0 });
        const part = rt.world.create('part', b);
        part.position.x = 1;
        rt.world.addComponent(part, 'Collider', {});
        rt.setMode('play');
        rt.update(STEP);
        const body = physicsOf(rt)!.bodyOf(b)!;
        assert.ok(near(body.mass(), 4, 1e-3), `mass ${body.mass()}`);
        setField(rt, b, 'RigidBody', 'mass', 10);
        setField(rt, b, 'RigidBody', 'type', 'fixed');
        rt.update(STEP);
        assert.ok(body.isFixed(), 'now fixed');
        setField(rt, b, 'RigidBody', 'type', 'dynamic');
        rt.update(STEP);
        assert.ok(near(body.mass(), 10, 1e-3), `mass ${body.mass()}`);
        // a collider removed: the rest carries the mass
        rt.world.removeComponent(part, 'Collider');
        rt.update(STEP);
        assert.ok(near(body.mass(), 10, 1e-3), `mass ${body.mass()}`);
        rt.dispose();
    },

    async 'physics: removing a body hands its child colliders on; removing an entity removes its body'() {
        const rt = await physicsRuntime();
        const outer = box(rt, 'outer', 0, { gravityScale: 0 });
        const inner = rt.world.create('inner', outer);
        rt.world.addComponent(inner, 'RigidBody', { gravityScale: 0 });
        const leaf = rt.world.create('leaf', inner);
        leaf.position.x = 2;
        rt.world.addComponent(leaf, 'Collider', {});
        rt.setMode('play');
        rt.update(STEP);
        const physics = physicsOf(rt)!;
        assert.equal(physics.colliderOf(leaf)!.parent(), physics.bodyOf(inner));
        rt.world.removeComponent(inner, 'RigidBody');
        rt.update(STEP);
        assert.equal(physics.colliderOf(leaf)!.parent(), physics.bodyOf(outer));
        const before = physics.world!.bodies.len();
        rt.world.remove(outer);
        rt.update(STEP);
        assert.equal(physics.world!.bodies.len(), before - 1);
        assert.equal(physics.world!.colliders.len(), 0);
        rt.dispose();
    },
};
