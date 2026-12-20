import { Matrix4, Quaternion, Vector3, type Object3D } from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Collider as RapierCollider, RigidBody as RapierBody, World as RapierWorld } from '@dimforge/rapier3d-compat';
import type { ThreeEntity } from '../three/ecs';
import { defineComponent } from '../three/schema';
import type { ComponentKind } from './kinds';
import type { Runtime } from './runtime';

/**
 * Physics, with [Rapier](https://rapier.rs): the `RigidBody` and `Collider` components.
 *
 * Rapier is an optional peer dependency (`@dimforge/rapier3d-compat`), loaded the first time a
 * game in play mode has a physics component, so a game without physics never loads it. Physics
 * only runs in play mode: in edit mode bodies stay where they were placed.
 *
 * - `RigidBody`: makes its entity a body that moves (dynamic), is moved by its entity (kinematic),
 *   or never moves (fixed).
 * - `Collider`: a shape. It belongs to the body on its entity, or on the nearest parent entity
 *   with one; with neither, it's a fixed collider of its own.
 *
 * Each fixed update, after the components' `fixedUpdate`, the world steps; dynamic bodies then
 * move their entities. Moving a body's entity yourself (a script, the gizmo) moves the body there.
 *
 * @module
 */

/** The Rapier 3D module. @category Physics */
export type Rapier3D = typeof RAPIER;

/** A project's physics settings. @category Physics */
export interface PhysicsSettings {
    /** metres per second²; default 9.81 down */
    gravity: { x: number; y: number; z: number };
}

/** Physics settings for a new project. @category Physics */
export function defaultPhysics(): PhysicsSettings {
    return { gravity: { x: 0, y: -9.81, z: 0 } };
}

/** The component names physics uses: a scene with one of these needs Rapier. @category Physics */
export const PHYSICS_COMPONENTS = ['RigidBody', 'Collider'] as const;

/* ── loading Rapier ────────────────────────────────────────────── */

export { RAPIER_GLOBAL } from './rapier-global';

let loader: () => Promise<Rapier3D> = async () => {
    const mod = (await import('@dimforge/rapier3d-compat')) as Rapier3D & { default?: Rapier3D };
    return mod.default ?? mod;
};
let loading: Promise<Rapier3D> | null = null;
let loaded: Rapier3D | null = null;

/**
 * Replaces how Rapier is loaded (default: `import('@dimforge/rapier3d-compat')`). An exported
 * game's player uses this to take Rapier from a script of its own.
 *
 * @category Physics
 */
export function setRapierLoader(load: () => Promise<Rapier3D>): void {
    loader = load;
    loading = null;
    loaded = null;
}

/**
 * Loads and starts Rapier once; later calls return the same module.
 *
 * @category Physics
 */
export function loadRapier(): Promise<Rapier3D> {
    loading ??= loader().then(async (R) => {
        await R.init();
        loaded = R;
        return R;
    }).catch((error) => {
        loading = null;
        throw error;
    });
    return loading;
}

/* ── the components ────────────────────────────────────────────── */

/** The kinds of body a `RigidBody` can be. @category Physics */
export const BODY_TYPES = ['dynamic', 'kinematic', 'fixed'] as const;

/**
 * The fields of a `RigidBody` component.
 *
 * @category Physics
 */
export interface RigidBodyComponent {
    /** dynamic: moved by physics; kinematic: moved by its entity, pushes others; fixed: never moves */
    type: (typeof BODY_TYPES)[number];
    /** kg, shared among its colliders by their volume */
    mass: number;
    /** slows its movement down over time */
    linearDamping: number;
    /** slows its turning down over time */
    angularDamping: number;
    /** multiplies the project's gravity for this body; 0: it floats */
    gravityScale: number;
    lockRotationX: boolean;
    lockRotationY: boolean;
    lockRotationZ: boolean;
    /** continuous collision detection, for fast things that would pass through thin walls */
    ccd: boolean;
}

/** The shapes a `Collider` can be. @category Physics */
export const COLLIDER_SHAPES = ['box', 'sphere', 'capsule', 'cylinder', 'cone'] as const;

/**
 * The fields of a `Collider` component. Sizes follow the `Mesh` component's, so a collider with
 * the same shape and size fits a mesh: a sphere's diameter is `size.x`; a capsule, cylinder or
 * cone stands along Y, `size.x` wide and `size.y` tall. The entity's scale scales it.
 *
 * @category Physics
 */
export interface ColliderComponent {
    shape: (typeof COLLIDER_SHAPES)[number];
    size: { x: number; y: number; z: number };
    /** its centre, from the entity's origin, in the entity's space */
    center: { x: number; y: number; z: number };
    /** 0: ice; 1 and over: grippy */
    friction: number;
    /** 0: no bounce; 1: bounces back as high */
    bounciness: number;
    /** a sensor detects overlaps but doesn't collide */
    sensor: boolean;
}

const dynamicOnly = (b: RigidBodyComponent) => b.type === 'dynamic';

function rigidBodyKind(physics: Physics): ComponentKind<RigidBodyComponent> {
    const type = defineComponent('RigidBody', {
        type: { type: 'enum', options: BODY_TYPES, default: 'dynamic' },
        mass: { type: 'number', default: 1, min: 0.001, step: 0.1, showIf: dynamicOnly },
        linearDamping: { type: 'number', default: 0, min: 0, step: 0.05, showIf: dynamicOnly },
        angularDamping: { type: 'number', default: 0.05, min: 0, step: 0.05, showIf: dynamicOnly },
        gravityScale: { type: 'number', default: 1, step: 0.1, showIf: dynamicOnly },
        lockRotationX: { type: 'boolean', default: false, label: 'Lock rotation X', showIf: dynamicOnly },
        lockRotationY: { type: 'boolean', default: false, label: 'Lock rotation Y', showIf: dynamicOnly },
        lockRotationZ: { type: 'boolean', default: false, label: 'Lock rotation Z', showIf: dynamicOnly },
        ccd: { type: 'boolean', default: false, label: 'Continuous collision', showIf: dynamicOnly },
    }, null) as any;
    return {
        type,
        origin: 'builtin',
        description: 'Makes the entity a physics body: dynamic, kinematic or fixed. Give it a Collider.',
        start: (e) => physics.addBody(e),
        changed: (e, _b, _ctx, field) => {
            if (field !== undefined) physics.bodyChanged(e);
        },
        stop: (e) => physics.removeBody(e),
    };
}

function colliderKind(physics: Physics): ComponentKind<ColliderComponent> {
    const type = defineComponent('Collider', {
        shape: { type: 'enum', options: COLLIDER_SHAPES, default: 'box' },
        size: { type: 'vec3', default: { x: 1, y: 1, z: 1 } },
        center: { type: 'vec3', default: { x: 0, y: 0, z: 0 } },
        friction: { type: 'number', default: 0.5, min: 0, step: 0.05 },
        bounciness: { type: 'number', default: 0, min: 0, max: 1, step: 0.05 },
        sensor: { type: 'boolean', default: false },
    }, null) as any;
    return {
        type,
        origin: 'builtin',
        description: "A physics shape: box, sphere, capsule, cylinder or cone. It's part of the RigidBody on its entity or a parent.",
        start: (e) => physics.addCollider(e),
        changed: (e, _c, _ctx, field) => {
            // its own fields: rebuild it; the entity's transform: a body follows by itself
            if (field !== undefined) physics.colliderChanged(e);
        },
        stop: (e) => physics.removeCollider(e),
    };
}

/* ── the simulation ────────────────────────────────────────────── */

interface BodyRecord {
    entity: ThreeEntity;
    body: RapierBody | null;
    colliders: Set<ColliderRecord>;
    /** its entity's world matrix when physics last placed it (or saw it) */
    seen: Matrix4;
}

interface ColliderRecord {
    entity: ThreeEntity;
    collider: RapierCollider | null;
    /** null: a fixed collider of its own */
    owner: BodyRecord | null;
    seen: Matrix4;
    volume: number;
}

const _p = new Vector3();
const _q = new Quaternion();
const _s = new Vector3();
const _m = new Matrix4();
const _m2 = new Matrix4();
const _v = new Vector3();

function same(a: Matrix4, b: Matrix4): boolean {
    for (let i = 0; i < 16; i++) if (Math.abs(a.elements[i] - b.elements[i]) > 1e-6) return false;
    return true;
}

const physicsByRuntime = new WeakMap<Runtime, Physics>();

/**
 * A runtime's physics: the Rapier world while in play mode, and the bodies and colliders in it.
 * Made by {@link definePhysics}; find it with {@link physicsOf}.
 *
 * @category Physics
 */
export class Physics {
    settings: PhysicsSettings = defaultPhysics();
    /** the Rapier module, once loaded */
    rapier: Rapier3D | null = loaded;
    /** the Rapier world, in play mode once Rapier is loaded */
    world: RapierWorld | null = null;
    /** why Rapier didn't load, if it didn't */
    error: unknown = null;

    private readonly bodies = new Map<ThreeEntity, BodyRecord>();
    private readonly colliders = new Map<ThreeEntity, ColliderRecord>();
    /** bodies and colliders to make (or remake) at the next step */
    private readonly pendingBodies = new Set<ThreeEntity>();
    private readonly pendingColliders = new Set<ThreeEntity>();
    private readonly changedBodies = new Set<ThreeEntity>();

    constructor(readonly runtime: Runtime) {
        runtime.on('mode', (mode) => {
            if (mode === 'edit') this.freeWorld();
        });
    }

    /** Applies a project's physics settings. */
    configure(settings: Partial<PhysicsSettings> | undefined): void {
        this.settings = { ...defaultPhysics(), ...settings };
        if (this.world) this.world.gravity = { ...this.settings.gravity };
    }

    /** Loads Rapier, if it isn't already (it loads by itself when needed; this is to load it early). */
    async load(): Promise<Rapier3D> {
        const R = await loadRapier();
        this.rapier = R;
        return R;
    }

    /** Whether the scene has any physics component (so Rapier is needed). */
    needed(): boolean {
        return this.runtime.world.query().some((e) => PHYSICS_COMPONENTS.some((n) => n in e.userData.components));
    }

    /** The Rapier body of an entity's `RigidBody`, while the game runs. */
    bodyOf(entity: ThreeEntity): RapierBody | null {
        return this.bodies.get(entity)?.body ?? null;
    }

    /** The Rapier collider of an entity's `Collider`, while the game runs. */
    colliderOf(entity: ThreeEntity): RapierCollider | null {
        return this.colliders.get(entity)?.collider ?? null;
    }

    /* ── components starting and stopping ─────────────────────── */

    addBody(entity: ThreeEntity): void {
        // in edit mode nothing simulates, but Rapier starts loading, so Play doesn't wait for it
        if (this.runtime.mode !== 'play') return this.wake();
        this.bodies.set(entity, { entity, body: null, colliders: new Set(), seen: new Matrix4() });
        this.pendingBodies.add(entity);
        // colliders below it may belong to it now
        for (const c of this.colliders.values()) if (c.entity === entity || this.isBelow(c.entity, entity)) this.pendingColliders.add(c.entity);
        this.wake();
    }

    bodyChanged(entity: ThreeEntity): void {
        if (this.bodies.has(entity)) this.changedBodies.add(entity);
    }

    removeBody(entity: ThreeEntity): void {
        const rec = this.bodies.get(entity);
        if (!rec) return;
        this.bodies.delete(entity);
        this.pendingBodies.delete(entity);
        this.changedBodies.delete(entity);
        // its colliders go with its Rapier body: make them again, on another body or on their own
        for (const c of rec.colliders) {
            c.collider = null;
            c.owner = null;
            if (this.colliders.has(c.entity)) this.pendingColliders.add(c.entity);
        }
        if (rec.body && this.world) this.world.removeRigidBody(rec.body);
    }

    addCollider(entity: ThreeEntity): void {
        // in edit mode nothing simulates, but Rapier starts loading, so Play doesn't wait for it
        if (this.runtime.mode !== 'play') return this.wake();
        this.colliders.set(entity, { entity, collider: null, owner: null, seen: new Matrix4(), volume: 0 });
        this.pendingColliders.add(entity);
        this.wake();
    }

    colliderChanged(entity: ThreeEntity): void {
        if (this.colliders.has(entity)) this.pendingColliders.add(entity);
    }

    removeCollider(entity: ThreeEntity): void {
        const rec = this.colliders.get(entity);
        if (!rec) return;
        this.colliders.delete(entity);
        this.pendingColliders.delete(entity);
        this.dropCollider(rec);
    }

    /* ── stepping ─────────────────────────────────────────────── */

    /**
     * Advances physics by `dt` seconds: makes what's pending, follows entities that were moved,
     * steps, and moves dynamic bodies' entities. The runtime calls it each fixed update in play
     * mode.
     */
    step(dt: number): void {
        if (!this.ready()) return;
        const world = this.world!;
        this.build();

        // entities moved since the last step (by a script, the gizmo): their bodies follow
        for (const rec of this.bodies.values()) {
            const body = rec.body;
            if (!body) continue;
            rec.entity.updateWorldMatrix(true, false);
            if (body.isKinematic()) {
                rec.entity.matrixWorld.decompose(_p, _q, _s);
                body.setNextKinematicTranslation(_p);
                body.setNextKinematicRotation(_q);
            } else if (!same(rec.entity.matrixWorld, rec.seen)) {
                rec.entity.matrixWorld.decompose(_p, _q, _s);
                body.setTranslation(_p, true);
                body.setRotation(_q, true);
            }
            rec.seen.copy(rec.entity.matrixWorld);
        }
        for (const rec of this.colliders.values()) {
            if (rec.owner || !rec.collider) continue;
            rec.entity.updateWorldMatrix(true, false);
            if (same(rec.entity.matrixWorld, rec.seen)) continue;
            this.pendingColliders.add(rec.entity);
        }
        if (this.pendingColliders.size) this.build();

        world.timestep = dt;
        world.step();

        // dynamic bodies move their entities (parents first, so children see where they are)
        for (const rec of this.bodies.values()) {
            const body = rec.body;
            if (!body || !body.isDynamic()) continue;
            this.place(rec.entity, body);
            rec.entity.updateWorldMatrix(false, false);
            rec.seen.copy(rec.entity.matrixWorld);
        }
    }

    /** Frees the Rapier world (back to edit mode, or the runtime is done). */
    freeWorld(): void {
        this.world?.free();
        this.world = null;
        this.bodies.clear();
        this.colliders.clear();
        this.pendingBodies.clear();
        this.pendingColliders.clear();
        this.changedBodies.clear();
    }

    /* ── internals ────────────────────────────────────────────── */

    /** Whether there's a world to step: loads Rapier, and makes the world, as needed. */
    private ready(): boolean {
        if (this.runtime.mode !== 'play') return false;
        // a scene without physics doesn't load Rapier, or make a world
        if (!this.world && !this.bodies.size && !this.colliders.size) return false;
        if (!this.rapier) {
            this.wake();
            return false;
        }
        this.world ??= new this.rapier.World({ ...this.settings.gravity });
        return true;
    }

    /** Starts loading Rapier if something needs it. */
    private wake(): void {
        if (this.rapier || this.error) return;
        this.load().catch((error) => {
            this.error = error;
            console.error('[engine] physics: Rapier did not load', error);
        });
    }

    private isBelow(entity: Object3D, ancestor: Object3D): boolean {
        for (let p = entity.parent; p; p = p.parent) if (p === ancestor) return true;
        return false;
    }

    /** The body a collider on `entity` belongs to: on it, or on the nearest parent with one. */
    private ownerOf(entity: Object3D): BodyRecord | null {
        for (let o: Object3D | null = entity; o; o = o.parent) {
            const rec = this.bodies.get(o as ThreeEntity);
            if (rec) return rec;
        }
        return null;
    }

    private build(): void {
        const R = this.rapier!;
        const world = this.world!;

        // bodies, parents first
        const bodies = [...this.pendingBodies].filter((e) => this.bodies.has(e)).sort((a, b) => depth(a) - depth(b));
        this.pendingBodies.clear();
        for (const e of bodies) {
            const rec = this.bodies.get(e)!;
            const b = e.userData.components.RigidBody as unknown as RigidBodyComponent;
            e.updateWorldMatrix(true, false);
            e.matrixWorld.decompose(_p, _q, _s);
            const desc = b.type === 'fixed' ? R.RigidBodyDesc.fixed() : b.type === 'kinematic' ? R.RigidBodyDesc.kinematicPositionBased() : R.RigidBodyDesc.dynamic();
            desc.setTranslation(_p.x, _p.y, _p.z).setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
            rec.body = world.createRigidBody(desc);
            rec.seen.copy(e.matrixWorld);
            this.changedBodies.add(e);
        }

        // colliders: (re)made on their body, or on their own
        for (const e of this.pendingColliders) {
            const rec = this.colliders.get(e);
            if (!rec) continue;
            this.dropCollider(rec);
            const c = e.userData.components.Collider as unknown as ColliderComponent;
            const owner = this.ownerOf(e);
            if (owner && !owner.body) continue; // its body comes first; it's still pending
            const made = colliderDesc(R, c, e, owner?.entity ?? null);
            if (!made) continue;
            rec.collider = world.createCollider(made.desc, owner?.body ?? undefined);
            rec.owner = owner;
            rec.volume = made.volume;
            owner?.colliders.add(rec);
            if (owner) this.changedBodies.add(owner.entity);
            e.updateWorldMatrix(true, false);
            rec.seen.copy(e.matrixWorld);
        }
        this.pendingColliders.clear();

        for (const e of this.changedBodies) {
            const rec = this.bodies.get(e);
            if (rec?.body) this.applyBody(rec);
        }
        this.changedBodies.clear();
    }

    private dropCollider(rec: ColliderRecord): void {
        if (rec.collider && this.world) this.world.removeCollider(rec.collider, true);
        rec.collider = null;
        if (rec.owner) {
            rec.owner.colliders.delete(rec);
            this.changedBodies.add(rec.owner.entity);
        }
        rec.owner = null;
    }

    /** Applies a body's fields, and shares its mass among its colliders. */
    private applyBody(rec: BodyRecord): void {
        const R = this.rapier!;
        const body = rec.body!;
        const b = rec.entity.userData.components.RigidBody as unknown as RigidBodyComponent;
        const type = b.type === 'fixed' ? R.RigidBodyType.Fixed : b.type === 'kinematic' ? R.RigidBodyType.KinematicPositionBased : R.RigidBodyType.Dynamic;
        if (body.bodyType() !== type) body.setBodyType(type, true);
        body.setLinearDamping(Math.max(0, b.linearDamping));
        body.setAngularDamping(Math.max(0, b.angularDamping));
        body.setGravityScale(b.gravityScale, true);
        body.setEnabledRotations(!b.lockRotationX, !b.lockRotationY, !b.lockRotationZ, true);
        body.enableCcd(b.ccd);

        const mass = Math.max(0.001, b.mass);
        const colliders = [...rec.colliders].filter((c) => c.collider && !c.collider.isSensor());
        const total = colliders.reduce((sum, c) => sum + c.volume, 0);
        for (const c of colliders) c.collider!.setMass(total > 0 ? (mass * c.volume) / total : mass / colliders.length);
        body.setAdditionalMass(colliders.length ? 0 : mass, true);
    }

    /** Moves an entity to where its body is, keeping its scale. */
    private place(entity: ThreeEntity, body: RapierBody): void {
        const t = body.translation();
        const r = body.rotation();
        const parent = entity.parent;
        if (!parent || parent === this.runtime.world.root) {
            entity.position.set(t.x, t.y, t.z);
            entity.quaternion.set(r.x, r.y, r.z, r.w);
            return;
        }
        parent.updateWorldMatrix(true, false);
        entity.matrixWorld.decompose(_p, _q, _s);
        _m.compose(_v.set(t.x, t.y, t.z), _q.set(r.x, r.y, r.z, r.w), _s);
        _m2.copy(parent.matrixWorld).invert().multiply(_m);
        _m2.decompose(_p, _q, _s);
        entity.position.copy(_p);
        entity.quaternion.copy(_q);
    }
}

function depth(o: Object3D): number {
    let d = 0;
    for (let p = o.parent; p; p = p.parent) d++;
    return d;
}

/**
 * A collider's Rapier description: its shape, sized by the entity's world scale, placed relative
 * to its body's entity (or in the world, with none). Null for a shape of no size.
 */
function colliderDesc(R: Rapier3D, c: ColliderComponent, entity: ThreeEntity, bodyEntity: ThreeEntity | null): { desc: RAPIER.ColliderDesc; volume: number } | null {
    entity.updateWorldMatrix(true, false);
    const center = c.center ?? { x: 0, y: 0, z: 0 };
    // the collider's frame in the world: the entity's, moved to its centre
    _m.copy(entity.matrixWorld).multiply(_m2.makeTranslation(Number(center.x) || 0, Number(center.y) || 0, Number(center.z) || 0));
    _m.decompose(_p, _q, _s);
    const sx = Math.abs(_s.x), sy = Math.abs(_s.y), sz = Math.abs(_s.z);
    const size = c.size ?? { x: 1, y: 1, z: 1 };
    const x = Math.abs(Number(size.x) || 0) * sx;
    const y = Math.abs(Number(size.y) || 0) * sy;
    const z = Math.abs(Number(size.z) || 0) * sz;

    let desc: RAPIER.ColliderDesc;
    let volume: number;
    switch (c.shape) {
        case 'sphere': {
            const r = (Math.abs(Number(size.x) || 0) * Math.max(sx, sy, sz)) / 2;
            if (r <= 0) return null;
            desc = R.ColliderDesc.ball(r);
            volume = (4 / 3) * Math.PI * r ** 3;
            break;
        }
        case 'capsule': {
            const r = x / 2;
            const half = Math.max(0, y - x) / 2;
            if (r <= 0) return null;
            desc = R.ColliderDesc.capsule(half, r);
            volume = Math.PI * r * r * (2 * half) + (4 / 3) * Math.PI * r ** 3;
            break;
        }
        case 'cylinder':
        case 'cone': {
            const r = x / 2;
            if (r <= 0 || y <= 0) return null;
            desc = c.shape === 'cone' ? R.ColliderDesc.cone(y / 2, r) : R.ColliderDesc.cylinder(y / 2, r);
            volume = Math.PI * r * r * y * (c.shape === 'cone' ? 1 / 3 : 1);
            break;
        }
        default:
            if (x <= 0 || y <= 0 || z <= 0) return null;
            desc = R.ColliderDesc.cuboid(x / 2, y / 2, z / 2);
            volume = x * y * z;
    }

    if (bodyEntity) {
        // relative to the body, which is placed at its entity's position and rotation (no scale)
        bodyEntity.updateWorldMatrix(true, false);
        const bp = new Vector3(), bq = new Quaternion(), bs = new Vector3();
        bodyEntity.matrixWorld.decompose(bp, bq, bs);
        const inv = bq.clone().invert();
        _p.sub(bp).applyQuaternion(inv);
        _q.premultiply(inv);
    }
    desc.setTranslation(_p.x, _p.y, _p.z)
        .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
        .setFriction(Math.max(0, Number(c.friction) || 0))
        .setRestitution(Math.max(0, Number(c.bounciness) || 0))
        .setSensor(!!c.sensor);
    return { desc, volume };
}

/**
 * Sets up physics in a runtime: defines the `RigidBody` and `Collider` components, and steps
 * the world each fixed update in play mode. {@link defineBuiltins} calls it.
 *
 * @category Physics
 */
export function definePhysics(runtime: Runtime): ComponentKind[] {
    let physics = physicsByRuntime.get(runtime);
    if (!physics) {
        physics = new Physics(runtime);
        physicsByRuntime.set(runtime, physics);
        const p = physics;
        // after the components' fixedUpdate, so forces they add count this step
        runtime.addSystem({ animate: false, query: ['RigidBody'], fixedUpdate: (_entities, ctx) => p.step(ctx.dt) });
    }
    return [rigidBodyKind(physics), colliderKind(physics)];
}

/**
 * A runtime's physics (see {@link Physics}), if it has any.
 *
 * @category Physics
 */
export function physicsOf(runtime: Runtime): Physics | undefined {
    return physicsByRuntime.get(runtime);
}
