import type { Color, Euler, MathUtils, Quaternion, Vector2, Vector3 } from 'three';
import type { InputActionMap } from '../input/input-action-map';
import type { ThreeEntity } from '../three/ecs';
import type { ComponentType } from '../three/schema';
import type { World } from '../three/world';
import type { Runtime } from './runtime';

/**
 * When a component or system runs:
 *
 * - `'ambient'`: in edit mode and in play mode. Anything that animates or moves (animation,
 *   particles, rotators, moving platforms), so the scene looks alive while you edit.
 * - `'play'`: only in play mode. Game rules, player control, AI, physics.
 *
 * @category Engine
 */
export type RunLevel = 'ambient' | 'play';

/**
 * What the runtime is doing: `'edit'` runs only `ambient` components and systems; `'play'` runs
 * everything.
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
 *   or play began (for `play` components).
 * - `update`: every update while it runs.
 * - `fixedUpdate`: at a fixed rate ({@link Runtime.fixedStep}), for physics and other steps that
 *   must not depend on the frame rate.
 * - `changed`: a field was edited (through `World.changed`); `field` is undefined for the
 *   entity itself (transform, name) or "anything".
 * - `stop`: it stops running: removed, its entity removed, or play ended.
 *
 * @category Engine
 */
export interface ComponentHooks<T = any> {
    start?: ComponentHook<T>;
    update?: ComponentHook<T>;
    fixedUpdate?: ComponentHook<T>;
    changed?: (entity: ThreeEntity, self: T, ctx: FrameContext, field: string | undefined) => void;
    stop?: ComponentHook<T>;
}

/**
 * Where a kind comes from: built into the engine, a script module, or (later) a graph.
 *
 * @category Engine
 */
export type KindOrigin = 'builtin' | 'script';

/**
 * A component type the engine runs: its type (schema and constructor), its run level and its
 * hooks. Built-in components, script components and graph components all become one of these.
 *
 * @category Engine
 */
export interface ComponentKind<T extends object = any> extends ComponentHooks<T> {
    readonly type: ComponentType<T>;
    readonly runs: RunLevel;
    readonly origin: KindOrigin;
    /** a short description, e.g. for the editor's "add component" menu */
    readonly description?: string;
    /** the module source, for script components */
    readonly source?: string;
}

/**
 * A system the runtime runs each update: like a `WorldSystem`, with a run level.
 *
 * @category Engine
 */
export interface RuntimeSystem {
    /** default `'play'` */
    runs?: RunLevel;
    /** components an entity needs to be passed to the system; without, every entity */
    query?: string[];
    /** false skips it */
    enabled?: boolean;
    update?(entities: ThreeEntity[], ctx: FrameContext): void;
    fixedUpdate?(entities: ThreeEntity[], ctx: FrameContext): void;
}
