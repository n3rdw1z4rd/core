import type { RigidBody as RapierBody } from '@dimforge/rapier3d-compat';
import { assert, type TestSuite } from './assert';
import type { ThreeEntity } from '../three/ecs';
import { defineComponent } from '../three/schema';
import { Runtime, defineBuiltins, loadRapier, physicsOf, parseProject, applySettings, PROJECT_FORMAT } from '../engine';

const STEP = 1 / 60;

/** A runtime with the built-ins and Rapier (3D, or 2D) loaded. */
async function physicsRuntime(dimension: '3d' | '2d' = '3d'): Promise<Runtime> {
    await loadRapier(dimension);
    const rt = new Runtime({ fixedStep: STEP });
    defineBuiltins(rt);
    physicsOf(rt)!.configure({ dimension });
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
        const t = (physicsOf(rt)!.bodyOf(b) as RapierBody).translation();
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

    async 'physics: scripts hear collisionStart and collisionEnd, and use ctx.physics'() {
        const rt = await physicsRuntime();
        await rt.defineScript('Bouncer', `
            export const fields = { hits: { type: 'number', default: 0 }, ends: { type: 'number', default: 0 }, other: { type: 'string', default: '' } };
            export function collisionStart(entity, self, ctx, event) {
                self.hits++;
                self.other = event.other.name;
                // straight back up
                ctx.physics.setVelocity(entity, { x: 0, y: 0, z: 0 });
                ctx.physics.applyImpulse(entity, { x: 0, y: 5, z: 0 });
            }
            export function collisionEnd(entity, self) { self.ends++; }
        `);
        floor(rt);
        const ball = box(rt, 'ball', 2, {}, { shape: 'sphere' });
        rt.world.addComponent(ball, 'Bouncer');
        rt.setMode('play');
        let rose = false;
        let last = ball.position.y;
        for (let i = 0; i < 120; i++) {
            rt.update(STEP);
            if (ball.position.y > last + 1e-3 && (ball.userData.components.Bouncer as any).hits > 0) rose = true;
            last = ball.position.y;
        }
        const b = ball.userData.components.Bouncer as unknown as { hits: number; ends: number; other: string };
        assert.ok(b.hits >= 1, `hit the floor: ${b.hits}`);
        assert.ok(b.ends >= 1, `and left it: ${b.ends}`);
        assert.equal(b.other, 'floor');
        assert.ok(rose, 'the impulse sent it back up');
        rt.dispose();
    },

    async 'physics: a sensor notices what passes through it, without stopping it'() {
        const rt = await physicsRuntime();
        const log: string[] = [];
        rt.define({
            type: defineComponent('Zone', {}, null),
            origin: 'builtin',
            collisionStart: (_e, _s, _ctx, ev) => log.push(`in ${ev.other.name} ${ev.sensor}`),
            collisionEnd: (_e, _s, _ctx, ev) => log.push(`out ${ev.other.name}`),
        });
        const zone = rt.world.create('zone');
        rt.world.addComponent(zone, 'Collider', { size: { x: 2, y: 2, z: 2 }, sensor: true });
        rt.world.addComponent(zone, 'Zone');
        const rock = box(rt, 'rock', 3, {}, { shape: 'sphere', size: { x: 0.5, y: 0.5, z: 0.5 } });
        rt.setMode('play');
        run(rt, 2);
        assert.deepEqual(log, ['in rock true', 'out rock']);
        assert.ok(rock.position.y < -3, `fell through: ${rock.position.y}`);
        // a kinematic body is noticed too
        const door = box(rt, 'door', 5, { type: 'kinematic' });
        run(rt, 0.1);
        for (let i = 0; i < 30; i++) {
            door.position.y -= 0.2;
            rt.update(STEP);
        }
        assert.ok(log.includes('in door true'), log.join());
        rt.dispose();
    },

    async 'physics: a script can remove an entity when it collides (a pickup)'() {
        const rt = await physicsRuntime();
        await rt.defineScript('Pickup', `
            export function collisionStart(entity, self, ctx, event) {
                if (event.sensor) ctx.runtime.world.remove(entity);
            }
        `);
        floor(rt);
        const coin = rt.world.create('coin');
        coin.position.y = 0.5;
        rt.world.addComponent(coin, 'Collider', { shape: 'sphere', sensor: true });
        rt.world.addComponent(coin, 'Pickup');
        const ball = box(rt, 'ball', 3, {}, { shape: 'sphere', size: { x: 0.5, y: 0.5, z: 0.5 } });
        const errors: unknown[] = [];
        rt.on('error', (e) => errors.push(e.error));
        rt.setMode('play');
        run(rt, 2);
        assert.equal(coin.parent, null);
        assert.ok(ball.position.y < 1, `the ball fell through the pickup to the floor: ${ball.position.y}`);
        assert.deepEqual(physicsOf(rt)!.touching(ball).map((e) => e.name), ['floor']);
        assert.deepEqual(errors, []);
        rt.dispose();
    },

    async 'physics: raycast finds the first collider, skips sensors and an excluded entity'() {
        const rt = await physicsRuntime();
        const ground = floor(rt);
        const crate = box(rt, 'crate', 2, { type: 'fixed' });
        const part = rt.world.create('part', crate);
        part.position.x = 3;
        rt.world.addComponent(part, 'Collider', {});
        const fog = rt.world.create('fog');
        fog.position.y = 5;
        rt.world.addComponent(fog, 'Collider', { size: { x: 4, y: 1, z: 4 }, sensor: true });
        const physics = physicsOf(rt)!;
        assert.equal(physics.raycast({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }), null); // nothing in edit mode
        rt.setMode('play');
        rt.update(STEP);
        const down = { x: 0, y: -2, z: 0 }; // any length
        let hit = physics.raycast({ x: 0, y: 10, z: 0 }, down)!;
        assert.equal(hit.entity, crate);
        assert.ok(Math.abs(hit.distance - 7.5) < 1e-3 && Math.abs(hit.point.y - 2.5) < 1e-3, `${hit.distance} ${hit.point.y}`);
        assert.ok(Math.abs(hit.normal.y - 1) < 1e-3, 'facing up');
        hit = physics.raycast({ x: 3, y: 10, z: 0 }, down)!;
        assert.equal(hit.entity, crate); // a child collider's hit is its body's
        assert.equal(hit.collider, part);
        assert.equal(physics.raycast({ x: 0, y: 10, z: 0 }, down, Infinity, { sensors: true })!.collider, fog);
        assert.equal(physics.raycast({ x: 0, y: 10, z: 0 }, down, Infinity, { exclude: crate })!.entity, ground);
        assert.equal(physics.raycast({ x: 0, y: 10, z: 0 }, down, 5), null); // too short
        rt.dispose();
    },

    async 'physics: a force lasts one step, an impulse kicks at once; velocities read and set'() {
        const rt = await physicsRuntime();
        const b = box(rt, 'b', 0, { mass: 2, gravityScale: 0, linearDamping: 0 });
        rt.setMode('play');
        rt.update(STEP);
        const physics = physicsOf(rt)!;
        physics.applyForce(b, { x: 120, y: 0, z: 0 }); // 60 m/s² for 1/60 s: 1 m/s
        rt.update(STEP);
        assert.ok(Math.abs(physics.velocity(b).x - 1) < 1e-3, `${physics.velocity(b).x}`);
        rt.update(STEP);
        assert.ok(Math.abs(physics.velocity(b).x - 1) < 1e-3, 'the force was gone the next step');
        physics.applyImpulse(b, { x: 0, y: 4, z: 0 }); // 4 kg·m/s on 2 kg
        assert.ok(Math.abs(physics.velocity(b).y - 2) < 1e-3, `${physics.velocity(b).y}`);
        physics.setVelocity(b, { x: 0, y: 0, z: -3 });
        physics.setAngularVelocity(b, { x: 0, y: 1, z: 0 });
        assert.deepEqual(physics.velocity(b).toArray(), [0, 0, -3]);
        assert.deepEqual(physics.angularVelocity(b).toArray(), [0, 1, 0]);
        assert.deepEqual(physics.velocity(rt.world.create('none')).toArray(), [0, 0, 0]);
        rt.dispose();
    },

    async 'physics: touching lists what is in contact now'() {
        const rt = await physicsRuntime();
        const ground = floor(rt);
        const b = box(rt, 'b', 0.6);
        rt.setMode('play');
        run(rt, 1);
        const physics = physicsOf(rt)!;
        assert.deepEqual(physics.touching(b), [ground]);
        assert.deepEqual(physics.touching(ground), [b]);
        b.position.y = 5;
        run(rt, 0.1);
        assert.deepEqual(physics.touching(b), []);
        rt.dispose();
    },

    async 'physics: a capsule along X lies down; hull and mesh shapes come from the entity\'s Mesh'() {
        const rt = await physicsRuntime();
        // the floor: a plane Mesh, as an exact mesh collider
        const ground = rt.world.create('ground');
        rt.world.addComponent(ground, 'Mesh', { shape: 'plane', size: { x: 20, y: 1, z: 20 } });
        rt.world.addComponent(ground, 'Collider', { shape: 'mesh' });
        const log = box(rt, 'log', 3, { lockRotationX: true, lockRotationY: true, lockRotationZ: true }, { shape: 'capsule', axis: 'x', size: { x: 1, y: 4, z: 1 } });
        const ball = rt.world.create('ball');
        ball.position.set(5, 3, 0);
        rt.world.addComponent(ball, 'Mesh', { shape: 'sphere', size: { x: 2, y: 2, z: 2 } });
        rt.world.addComponent(ball, 'RigidBody', {});
        rt.world.addComponent(ball, 'Collider', { shape: 'hull' });
        rt.setMode('play');
        run(rt, 3);
        assert.ok(Math.abs(log.position.y - 0.5) < 0.03, `the log rests on its side: ${log.position.y}`);
        assert.ok(Math.abs(ball.position.y - 1) < 0.05, `the ball rests on its hull: ${ball.position.y}`);
        // the capsule really lies along X: a ray down at x = 1.5 hits it
        const hit = physicsOf(rt)!.raycast({ x: 1.5, y: 5, z: 0 }, { x: 0, y: -1, z: 0 })!;
        assert.equal(hit.entity, log);
        rt.dispose();
    },

    async 'physics 2D: a box falls on the X–Y plane, keeps its Z, and turns about Z only'() {
        const rt = await physicsRuntime('2d');
        floor(rt);
        const b = box(rt, 'box', 4);
        b.position.z = 3; // in 2D, Z is where it's drawn: the floor is still under it
        b.rotation.z = 0.4;
        const physics = physicsOf(rt)!;
        rt.setMode('play');
        run(rt, 3);
        assert.equal(physics.dimension, '2d');
        assert.ok(near(b.position.y, 0.5, 0.03), `resting on the floor: y = ${b.position.y}`);
        assert.equal(b.position.z, 3);
        // it tipped onto a side: a quarter turn about Z, and no other turn
        const turn = ((b.rotation.z % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
        assert.ok(near(turn, 0, 0.02) || near(turn, Math.PI / 2, 0.02), `flat on a side: ${b.rotation.z}`);
        assert.ok(near(b.rotation.x, 0, 1e-6) && near(b.rotation.y, 0, 1e-6), `${b.rotation.toArray()}`);
        // a 2D body: its translation has no z
        assert.equal('z' in (physics.bodyOf(b) as any).translation(), false);
        rt.dispose();
    },

    async 'physics 2D: forces, velocities and turning speed; locked rotation; gravity from settings'() {
        const rt = await physicsRuntime('2d');
        physicsOf(rt)!.configure({ dimension: '2d', gravity: { x: 0, y: 0, z: -50 } }); // no gravity in the plane
        const b = box(rt, 'b', 0, { mass: 2, linearDamping: 0, angularDamping: 0 });
        const still = box(rt, 'still', 0, { lockRotationZ: true, angularDamping: 0 });
        still.position.x = 10;
        rt.setMode('play');
        rt.update(STEP);
        const physics = physicsOf(rt)!;
        physics.applyImpulse(b, { x: 4, y: 0, z: 99 }); // 4 kg·m/s on 2 kg; z is ignored
        assert.deepEqual(physics.velocity(b).toArray(), [2, 0, 0]);
        physics.setAngularVelocity(b, { x: 5, y: 5, z: 1.5 });
        assert.deepEqual(physics.angularVelocity(b).toArray(), [0, 0, 1.5]);
        physics.applyTorqueImpulse(still, { x: 0, y: 0, z: 3 });
        run(rt, 0.5);
        assert.ok(near(b.position.x, 1, 0.05), `2 m/s for half a second: ${b.position.x}`);
        assert.ok(near(b.position.y, 0, 1e-6), `no gravity: ${b.position.y}`);
        assert.ok(b.rotation.z > 0.5, `turning: ${b.rotation.z}`);
        assert.ok(near(still.rotation.z, 0, 1e-9), `locked: ${still.rotation.z}`);
        rt.dispose();
    },

    async 'physics 2D: raycasts, touching, sensors and collision hooks'() {
        const rt = await physicsRuntime('2d');
        const log: string[] = [];
        rt.define({
            type: defineComponent('Zone', {}, null),
            origin: 'builtin',
            collisionStart: (_e, _s, _ctx, ev) => log.push(`in ${ev.other.name} ${ev.sensor}`),
        });
        const ground = floor(rt);
        const zone = rt.world.create('zone');
        zone.position.y = 2;
        rt.world.addComponent(zone, 'Collider', { size: { x: 2, y: 1, z: 2 }, sensor: true });
        rt.world.addComponent(zone, 'Zone');
        const ball = box(rt, 'ball', 4, {}, { shape: 'sphere' });
        rt.setMode('play');
        run(rt, 2);
        const physics = physicsOf(rt)!;
        assert.deepEqual(log, ['in ball true']);
        assert.deepEqual(physics.touching(ball), [ground]);
        // a ray down (its z doesn't matter) hits the ball's top, then the floor beside it
        let hit = physics.raycast({ x: 0, y: 10, z: 7 }, { x: 0, y: -1, z: 0 })!;
        assert.equal(hit.entity, ball);
        assert.ok(near(hit.point.y, 1, 0.02) && hit.point.z === 7 && near(hit.normal.y, 1, 1e-3), `${hit.point.toArray()} ${hit.normal.toArray()}`);
        hit = physics.raycast({ x: 3, y: 10, z: 0 }, { x: 0, y: -1, z: 0 })!;
        assert.equal(hit.entity, ground);
        assert.equal(physics.raycast({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: -1 }), null); // straight into the screen: no 2D direction
        rt.dispose();
    },

    async 'physics 2D: shapes are outlines on the plane (capsule along X, cylinder, cone, hull, mesh)'() {
        const rt = await physicsRuntime('2d');
        floor(rt);
        const log = box(rt, 'log', 3, { lockRotationZ: true }, { shape: 'capsule', axis: 'x', size: { x: 1, y: 4, z: 1 } });
        const can = box(rt, 'can', 3, { lockRotationZ: true }, { shape: 'cylinder', size: { x: 1, y: 2, z: 1 } });
        can.position.x = 5;
        const cone = box(rt, 'cone', 3, { lockRotationZ: true }, { shape: 'cone', size: { x: 2, y: 2, z: 2 } });
        cone.position.x = -5;
        const crate = rt.world.create('crate');
        crate.position.set(8, 3, 0);
        rt.world.addComponent(crate, 'Mesh', { shape: 'box', size: { x: 2, y: 2, z: 2 } });
        rt.world.addComponent(crate, 'RigidBody', { lockRotationZ: true });
        rt.world.addComponent(crate, 'Collider', { shape: 'hull' });
        // a plane Mesh faces up (edge-on to X–Y): no 2D mesh; turned to face the camera, it has one
        const edgeOn = rt.world.create('edge-on');
        rt.world.addComponent(edgeOn, 'Mesh', { shape: 'plane', size: { x: 2, y: 1, z: 2 } });
        const wall = rt.world.create('wall');
        wall.position.set(-9, 2, 0);
        wall.rotation.x = Math.PI / 2;
        rt.world.addComponent(wall, 'Mesh', { shape: 'plane', size: { x: 2, y: 1, z: 2 } });
        rt.world.addComponent(wall, 'Collider', { shape: 'mesh' });
        const warned: string[] = [];
        const warn = console.warn;
        console.warn = (m: string) => warned.push(m);
        try {
            rt.world.addComponent(edgeOn, 'Collider', { shape: 'mesh' });
            rt.setMode('play');
            run(rt, 3);
        } finally {
            console.warn = warn;
        }
        assert.ok(warned.some((m) => m.includes('edge-on')), warned.join());
        assert.ok(near(log.position.y, 0.5, 0.03), `the log lies on its side: ${log.position.y}`);
        assert.ok(near(can.position.y, 1, 0.03), `the cylinder stands, 2 tall: ${can.position.y}`);
        assert.ok(near(cone.position.y, 1, 0.03), `the cone stands on its base: ${cone.position.y}`);
        assert.ok(near(crate.position.y, 1, 0.03), `the crate's hull is its square: ${crate.position.y}`);
        const physics = physicsOf(rt)!;
        assert.equal(physics.raycast({ x: 1.5, y: 5, z: 0 }, { x: 0, y: -1, z: 0 })!.entity, log);
        assert.equal(physics.raycast({ x: -9, y: 5, z: 0 }, { x: 0, y: -1, z: 0 })!.entity, wall); // the wall, standing up
        rt.dispose();
    },

    async 'physics: switching 3D and 2D while playing remakes the world, and bodies carry on'() {
        await loadRapier('2d');
        const rt = await physicsRuntime('3d');
        floor(rt);
        const b = box(rt, 'b', 4);
        const physics = physicsOf(rt)!;
        rt.setMode('play');
        run(rt, 0.2);
        const y = b.position.y;
        assert.ok(y < 4, `falling in 3D: ${y}`);
        physics.configure({ dimension: '2d' });
        rt.update(STEP);
        assert.equal('z' in (physics.world as any).gravity, false); // a 2D world
        assert.ok(b.position.y <= y, 'carries on from where it was');
        run(rt, 3);
        assert.ok(near(b.position.y, 0.5, 0.03), `and lands: ${b.position.y}`);
        physics.configure({ dimension: '3d' });
        rt.update(STEP);
        assert.equal('z' in (physics.world as any).gravity, true);
        rt.dispose();
    },

    async 'physics: projects saved before 2D are 3D'() {
        const doc = parseProject(JSON.stringify({ format: PROJECT_FORMAT, version: 1, name: 'Old', start: 'scenes/main.scene.json', scenes: ['scenes/main.scene.json'], settings: { physics: { gravity: { x: 0, y: -1, z: 0 } } } }));
        assert.deepEqual(doc.settings.physics, { dimension: '3d', gravity: { x: 0, y: -1, z: 0 } });
    },
};
