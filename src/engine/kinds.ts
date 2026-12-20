import type { Color, Euler, MathUtils, Quaternion, Vector2, Vector3 } from 'three';
import type { InputActionMap } from '../input/input-action-map';
import type { ThreeEntity } from '../three/ecs';
import type { ComponentType } from '../three/schema';
import type { World } from '../three/world';
import type { Runtime } from './runtime';

/**
 * What the runtime is doing. Every component runs in both modes: it starts, it hears `changed`,
 * and it stops. The difference is the per-frame hooks:
 *
 * - `'edit'`: `update` and `fixedUpdate` run only for components whose `animate` field is on
 *   (the default), and for systems whose `animate` isn't false. Turn it off for a component
 *   that shouldn't act while you edit (player control, AI).
 * - `'play'`: everything runs. Changing mode restarts every component, so the game starts
 *   from the scene as it is.
 *
 * @category Engine
 */
export type RunMode = 'edit' | 'play';

/**
 * Passed to every component hook and system.
 *
 * @category Engine
 */
export interface FrameContext {
    /** seconds since the last update, after the time scale (the fixed step, in `fixedUpdate`) */
    dt: number;
    /** seconds of scaled time since the runtime started */
    time: number;
    /** updates since the runtime started */
    frame: number;
    mode: RunMode;
    runtime: Runtime;
    world: World;
    /** the project's input actions, if the runtime has an input map */
    input: InputActionMap | null;
    /**
     * three.js math classes, for scripts (a script module can't import packages):
     * `new ctx.three.Vector3(0, 1, 0)`.
     */
    three: ScriptMath;
    /** physics: raycasts, forces, velocities (see {@link ScriptPhysics}); null without it */
    physics: ScriptPhysics | null;
}

/** A vector a physics call takes: a `Vector3`, or anything with x, y and z. @category Physics */
export interface VectorLike {
    x: number;
    y: number;
    z: number;
}

/**
 * What a raycast hit.
 *
 * @category Physics
 */
export interface RaycastHit {
    /** the body's entity, or the collider's own entity if it has no body */
    entity: ThreeEntity;
    /** the entity with the `Collider` that was hit */
    collider: ThreeEntity;
    /** where, in world space */
    point: Vector3;
    /** the surface's normal there, in world space */
    normal: Vector3;
    /** how far along the ray */
    distance: number;
}

/**
 * Physics for scripts, as `ctx.physics`. Its calls take entities: a body is the entity with the
 * `RigidBody`. They do nothing (or return nothing) in edit mode, or for an entity without a body.
 *
 * ```js
 * export function fixedUpdate(entity, self, ctx) {
 *     if (ctx.input.isActionPressed('jump') && ctx.physics.raycast(entity.position, { x: 0, y: -1, z: 0 }, 0.6, { exclude: entity }))
 *         ctx.physics.applyImpulse(entity, { x: 0, y: self.jump, z: 0 });
 * }
 * ```
 *
 * @category Physics
 */
export interface ScriptPhysics {
    /**
     * The first collider along a ray from `origin` in `direction` (any length), up to
     * `maxDistance`. Sensors are skipped unless `options.sensors`; `options.exclude` skips an
     * entity's body (or collider).
     */
    raycast(origin: VectorLike, direction: VectorLike, maxDistance?: number, options?: { exclude?: ThreeEntity; sensors?: boolean }): RaycastHit | null;
    /** Pushes a body for this step (call it each `fixedUpdate` it should push), in newtons. */
    applyForce(entity: ThreeEntity, force: VectorLike): void;
    /** Kicks a body at once (kg·m/s): a jump, a hit. */
    applyImpulse(entity: ThreeEntity, impulse: VectorLike): void;
    /** Turns a body for this step, around each axis, in N·m. */
    applyTorque(entity: ThreeEntity, torque: VectorLike): void;
    /** Spins a body at once. */
    applyTorqueImpulse(entity: ThreeEntity, impulse: VectorLike): void;
    /** A body's velocity, metres per second (zero without a body). */
    velocity(entity: ThreeEntity): Vector3;
    setVelocity(entity: ThreeEntity, velocity: VectorLike): void;
    /** A body's spin, radians per second around each axis. */
    angularVelocity(entity: ThreeEntity): Vector3;
    setAngularVelocity(entity: ThreeEntity, velocity: VectorLike): void;
    /** The entities whose colliders touch this entity's (its body's, or its own collider). */
    touching(entity: ThreeEntity): ThreeEntity[];
}

/**
 * A collision starting or ending, as the `collisionStart` and `collisionEnd` hooks get it.
 *
 * @category Physics
 */
export interface CollisionEvent {
    /** the other body's entity (or the other collider's, if it has no body) */
    other: ThreeEntity;
    /** this side's collider entity */
    collider: ThreeEntity;
    /** the other side's collider entity */
    otherCollider: ThreeEntity;
    /** true if either collider is a sensor: an overlap, not a collision */
    sensor: boolean;
}

/**
 * The three.js math classes a script gets as `ctx.three`.
 *
 * @category Engine
 */
export interface ScriptMath {
    Vector2: typeof Vector2;
    Vector3: typeof Vector3;
    Quaternion: typeof Quaternion;
    Euler: typeof Euler;
    Color: typeof Color;
    MathUtils: typeof MathUtils;
}

/**
 * A component hook: the entity, its component, and the frame.
 *
 * @category Engine
 */
export type ComponentHook<T = any> = (entity: ThreeEntity, self: T, ctx: FrameContext) => void;

/**
 * What a component type does when it runs. Every hook is optional.
 *
 * - `start`: the component begins running: it was added, its entity was added, the scene loaded,
 *   or the mode changed.
 * - `update`: every update while it runs.
 * - `fixedUpdate`: at a fixed rate ({@link Runtime.fixedStep}), for physics and other steps that
 *   must not depend on the frame rate.
 *
 * In edit mode `update` and `fixedUpdate` only run if the component's `animate` field is on.
 * - `changed`: a field was edited (through `World.changed`); `field` is undefined for the
 *   entity itself (transform, name) or "anything".
 * - `stop`: it stops running: removed, its entity removed, or the mode changed.
 * - `collisionStart` and `collisionEnd`: in play mode, a collider of this entity (on it, or on its
 *   body's entity) started or stopped touching another; a sensor's overlaps too. See
 *   {@link CollisionEvent}.
 *
 * @category Engine
 */
export interface ComponentHooks<T = any> {
    start?: ComponentHook<T>;
    update?: ComponentHook<T>;
    fixedUpdate?: ComponentHook<T>;
    changed?: (entity: ThreeEntity, self: T, ctx: FrameContext, field: string | undefined) => void;
    stop?: ComponentHook<T>;
    collisionStart?: (entity: ThreeEntity, self: T, ctx: FrameContext, event: CollisionEvent) => void;
    collisionEnd?: (entity: ThreeEntity, self: T, ctx: FrameContext, event: CollisionEvent) => void;
}

/**
 * Where a kind comes from: built into the engine, a script module, or (later) a graph.
 *
 * @category Engine
 */
export type KindOrigin = 'builtin' | 'script';

/**
 * A component type the engine runs: its type (schema and constructor) and its hooks. Built-in
 * components, script components and graph components all become one of these. The runtime adds
 * an `animate` field to every kind's type (see {@link RunMode}).
 *
 * @category Engine
 */
export interface ComponentKind<T extends object = any> extends ComponentHooks<T> {
    readonly type: ComponentType<T>;
    readonly origin: KindOrigin;
    /** a short description, e.g. for the editor's "add component" menu */
    readonly description?: string;
    /** the module source, for script components */
    readonly source?: string;
}

/**
 * A system the runtime runs each update: like a `WorldSystem`.
 *
 * @category Engine
 */
export interface RuntimeSystem {
    /** false: only in play mode (default true: in edit mode too) */
    animate?: boolean;
    /** components an entity needs to be passed to the system; without, every entity */
    query?: string[];
    /** false skips it */
    enabled?: boolean;
    update?(entities: ThreeEntity[], ctx: FrameContext): void;
    fixedUpdate?(entities: ThreeEntity[], ctx: FrameContext): void;
}
