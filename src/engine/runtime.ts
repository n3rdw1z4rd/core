import { AssetLibrary } from './assets';
import { prefabCopy, type PrefabDoc, type SpawnOptions } from './prefabs';
import { Color, Euler, MathUtils, Quaternion, Vector2, Vector3 } from 'three';
import type { InputActionMap } from '../input/input-action-map';
import type { ThreeEntity } from '../three/ecs';
import { ComponentRegistry, componentToJson, type ComponentType, type FieldDef } from '../three/schema';
import { World } from '../three/world';
import { compileScript } from './script';
import type { CollisionEvent, ComponentKind, FrameContext, RunMode, RuntimeSystem, ScriptMath, ScriptPhysics } from './kinds';

const SCRIPT_MATH: ScriptMath = Object.freeze({ Vector2, Vector3, Quaternion, Euler, Color, MathUtils });

/**
 * The field the runtime adds to every component type: whether the component's `update` and
 * `fixedUpdate` run in edit mode. Hidden, because an editor shows it as a checkbox of its own.
 *
 * @category Engine
 */
export const ANIMATE_FIELD: Readonly<FieldDef> = Object.freeze({ type: 'boolean', default: true, label: 'Animate in editor', hidden: true });

// each type given to define(), with the animate field added (the same one each time, so defining
// a kind again with the same type doesn't rebuild its components)
const withAnimate = new WeakMap<ComponentType, ComponentType>();
const animated = new WeakSet<ComponentType>();

function addAnimate(type: ComponentType): ComponentType {
    if (animated.has(type)) return type;
    let out = withAnimate.get(type);
    if (out) return out;
    if ('animate' in type.schema.fields) throw new Error(`component "${type.schema.name}": "animate" is the runtime's own field; use another name`);
    out = {
        schema: { name: type.schema.name, fields: { ...type.schema.fields, animate: { ...ANIMATE_FIELD } } },
        ctor: type.ctor,
        create(data) {
            const c = type.create(data) as Record<string, any>;
            const a = (data as Record<string, unknown> | undefined)?.animate;
            c.animate = typeof a === 'boolean' ? a : true;
            return c;
        },
    };
    withAnimate.set(type, out);
    animated.add(out);
    return out;
}

/**
 * A hook or system that threw. The runtime stops running that one component (or system) until
 * its kind is defined again or the mode changes, so one broken script doesn't flood the console
 * or stop the rest of the game.
 *
 * @category Engine
 */
export interface RuntimeError {
    /** the component type's name, or `'system'` */
    kind: string;
    hook: 'start' | 'update' | 'fixedUpdate' | 'changed' | 'stop' | 'collisionStart' | 'collisionEnd';
    /** undefined for a system */
    entity?: ThreeEntity;
    error: unknown;
}

/** @category Engine */
export interface RuntimeEvents {
    error: [error: RuntimeError];
    mode: [mode: RunMode];
    /** a kind was defined, replaced (`previous` set) or removed (`kind` undefined) */
    kind: [name: string, kind: ComponentKind | undefined, previous: ComponentKind | undefined];
}

/** @category Engine */
export interface RuntimeOptions {
    /** the world to run; default a new one, with this runtime's registry */
    world?: World;
    /** input actions, passed to hooks as `ctx.input` and updated each frame */
    input?: InputActionMap | null;
    /** seconds per fixed update; default 1/60 */
    fixedStep?: number;
}

/**
 * Runs a {@link World}: owns its component kinds and systems, the edit/play mode, and the clock.
 *
 * Components run in both modes: they start and stop by themselves as they're added and removed,
 * as their entities come and go, and as the mode changes, by listening to the world's events.
 * In edit mode a component's `update` and `fixedUpdate` run only while its `animate` field is on
 * (the default); in play mode they always run. See {@link RunMode}.
 *
 * ```ts
 * const runtime = new Runtime();           // built-ins: see defineBuiltins
 * defineBuiltins(runtime);
 * await runtime.defineScript('Spin', `
 *     export const fields = { speed: { type: 'number', default: 1 } };
 *     export function update(entity, self, ctx) { entity.rotation.y += self.speed * ctx.dt; }
 * `);
 * const cube = runtime.world.create('cube');
 * runtime.world.addComponent(cube, 'Mesh');
 * runtime.world.addComponent(cube, 'Spin', { speed: 2 });
 * runtime.update(1 / 60);                  // or let a Player drive it
 * ```
 *
 * The runtime has its own {@link ComponentRegistry} (the world's), so two runtimes, or a reloaded
 * project, never see each other's component types.
 *
 * @category Engine
 */
export class Runtime {
    readonly world: World;
    readonly registry: ComponentRegistry;
    input: InputActionMap | null;
    /** the project's models, textures and audio, by path (see {@link loadProject}) */
    readonly assets = new AssetLibrary();
    /** the project's prefabs, by name (see {@link spawn}) */
    readonly prefabs = new Map<string, PrefabDoc>();

    /** seconds per fixed update */
    fixedStep: number;
    /** the most fixed updates in one update, so a long pause doesn't stall the game catching up */
    maxFixedSteps = 5;
    /** multiplies the time passed to {@link update}; 0 freezes time */
    timeScale = 1;
    /** true: {@link update} does nothing (input is still read) */
    paused = false;
    /** physics for hooks, as `ctx.physics` (set by `definePhysics`) */
    physics: ScriptPhysics | null = null;

    private _mode: RunMode = 'edit';
    private _time = 0;
    private _frame = 0;
    private accumulator = 0;

    private readonly kinds = new Map<string, ComponentKind>();
    /** running components, by kind name */
    private readonly running = new Map<string, Map<ThreeEntity, object>>();
    /** components (and systems) that threw; skipped until reset */
    private readonly failed = new Set<object>();
    private readonly systems: RuntimeSystem[] = [];
    private readonly listeners = new Map<keyof RuntimeEvents, Set<(...args: any[]) => void>>();
    private readonly unsubscribe: (() => void)[];

    constructor(options: RuntimeOptions = {}) {
        this.registry = options.world?.registry ?? new ComponentRegistry();
        this.world = options.world ?? new World({ registry: this.registry });
        this.input = options.input ?? null;
        this.fixedStep = options.fixedStep ?? 1 / 60;

        const w = this.world;
        this.unsubscribe = [
            w.on('entityAdded', (e) => {
                for (const name of w.componentNames(e)) this.startOne(name, e);
            }),
            w.on('entityRemoved', (e) => {
                for (const name of w.componentNames(e)) this.stopOne(name, e);
            }),
            w.on('componentAdded', (e, name) => {
                if (w.has(e)) this.startOne(name, e);
            }),
            w.on('componentRemoved', (e, name, component) => this.stopOne(name, e, component)),
            w.on('changed', (e, name, field) => this.changedOne(e, name, field)),
        ];
    }

    /* ── mode and clock ────────────────────────────────────────── */

    get mode(): RunMode {
        return this._mode;
    }

    /** seconds of scaled time since the runtime started */
    get time(): number {
        return this._time;
    }

    /** updates since the runtime started */
    get frame(): number {
        return this._frame;
    }

    /**
     * Whether the running component of kind `name` on `entity` gets its per-frame hooks: always
     * in play mode, and in edit mode while its `animate` field is on.
     */
    animates(entity: ThreeEntity, name: string): boolean {
        const component = this.running.get(name)?.get(entity) as { animate?: unknown } | undefined;
        return component !== undefined && (this._mode === 'play' || component.animate !== false);
    }

    /**
     * Switches between edit and play. Every component stops, then starts again in the new mode,
     * so the game starts from the scene as it is. Anything that failed gets another chance.
     */
    setMode(mode: RunMode): void {
        if (mode === this._mode) return;
        for (const name of this.kinds.keys()) this.stopKind(name);
        this.failed.clear();
        this._mode = mode;
        for (const name of this.kinds.keys()) this.startKind(name);
        this.accumulator = 0;
        this.emit('mode', mode);
    }

    /**
     * Advances the game by `realDt` seconds (before the time scale): reads input, runs the fixed
     * updates that are due, then every running `update`, then the systems. Call it once per frame.
     */
    update(realDt: number): void {
        this.input?.update();
        if (this.paused) return;

        const dt = Math.max(0, realDt) * this.timeScale;
        this._time += dt;
        this._frame++;

        this.accumulator += dt;
        let steps = 0;
        // a hair of tolerance, so 0.05 + 0.05 counts as a 0.1 step despite rounding
        while (this.accumulator >= this.fixedStep - 1e-9 && steps < this.maxFixedSteps) {
            this.accumulator = Math.max(0, this.accumulator - this.fixedStep);
            steps++;
            this.runHook('fixedUpdate', this.fixedStep);
            this.runSystems('fixedUpdate', this.fixedStep);
        }
        if (steps === this.maxFixedSteps) this.accumulator = Math.min(this.accumulator, this.fixedStep);

        this.runHook('update', dt);
        this.runSystems('update', dt);
    }

    /** A frame context for `dt`, e.g. to call a hook from outside an update. */
    context(dt = 0): FrameContext {
        return { dt, time: this._time, frame: this._frame, mode: this._mode, runtime: this, world: this.world, input: this.input, three: SCRIPT_MATH, physics: this.physics };
    }

    /**
     * Calls a collision hook on every running component of `entity` that has it (physics does,
     * after each step).
     */
    notify(entity: ThreeEntity, hook: 'collisionStart' | 'collisionEnd', event: CollisionEvent): void {
        const ctx = this.context(this.fixedStep);
        for (const name of this.world.componentNames(entity)) {
            const kind = this.kinds.get(name);
            const fn = kind?.[hook];
            const component = this.running.get(name)?.get(entity);
            if (!fn || component === undefined) continue;
            const key = this.failKey(name, entity);
            if (this.failed.has(key)) continue;
            try {
                fn(entity, component, ctx, event);
            } catch (error) {
                this.fail(key, { kind: name, hook, entity, error });
            }
        }
    }

    /* ── kinds ─────────────────────────────────────────────────── */

    /**
     * Defines a component kind, or replaces one of the same name (a script that was edited).
     * Its type is registered in the runtime's registry. Components of a replaced kind are rebuilt
     * from their saved fields with the new type (fields the new type doesn't have are dropped;
     * new ones get their defaults), then started again. So are components loaded with a scene
     * before their kind was defined.
     *
     * The kind that's kept, and returned, has the {@link ANIMATE_FIELD} added to its type.
     */
    define<T extends object>(given: ComponentKind<T>): ComponentKind<T> {
        const kind: ComponentKind<T> = { ...given, type: addAnimate(given.type) };
        const name = kind.type.schema.name;
        const previous = this.kinds.get(name);
        if (previous) this.stopKind(name);
        for (const key of [...this.failed]) if ((key as any).kind === name) this.failed.delete(key);

        const known = this.registry.get(name);
        this.registry.register(kind.type);
        this.kinds.set(name, kind);

        if (known !== kind.type) {
            // a scene loaded before its type was known keeps those components as saved JSON;
            // a replaced type's components are rebuilt from what they'd save
            for (const e of this.world.query(name)) {
                const old = e.userData.components[name] as Record<string, any>;
                e.userData.components[name] = kind.type.create(known ? componentToJson(known, old) : old);
            }
        }
        this.startKind(name);
        this.emit('kind', name, kind, previous);
        return kind;
    }

    /**
     * Compiles a script component's module source ({@link compileScript}) and defines it,
     * replacing the script of the same name if there is one. Throws a {@link ScriptError}, and
     * leaves the previous version running, if it doesn't compile.
     */
    async defineScript(name: string, source: string): Promise<ComponentKind> {
        return this.define(await compileScript(this, name, source));
    }

    /**
     * Removes a kind: its running components stop. Components of that type stay on their
     * entities (and are saved as they are), but no longer run.
     */
    undefine(name: string): void {
        const previous = this.kinds.get(name);
        if (!previous) return;
        this.stopKind(name);
        this.kinds.delete(name);
        this.emit('kind', name, undefined, previous);
    }

    /** The kind with this name. */
    kind(name: string): ComponentKind | undefined {
        return this.kinds.get(name);
    }

    /** Every defined kind, in the order defined. */
    allKinds(): ComponentKind[] {
        return [...this.kinds.values()];
    }

    /** The type of a defined kind (shorthand for `kind(name)?.type`). */
    typeOf(name: string): ComponentType | undefined {
        return this.kinds.get(name)?.type;
    }

    /** Whether the component of this kind on `entity` is running. */
    isRunning(entity: ThreeEntity, name: string): boolean {
        return this.running.get(name)?.has(entity) ?? false;
    }

    /* ── systems ───────────────────────────────────────────────── */

    /** Adds a system, run after the components each update, in the order added. */
    addSystem(system: RuntimeSystem): RuntimeSystem {
        this.systems.push(system);
        return system;
    }

    removeSystem(system: RuntimeSystem): void {
        const i = this.systems.indexOf(system);
        if (i >= 0) this.systems.splice(i, 1);
        this.failed.delete(system);
    }

    /* ── events ────────────────────────────────────────────────── */

    /** Listens for an event; returns a function that stops listening. */
    on<K extends keyof RuntimeEvents>(event: K, listener: (...args: RuntimeEvents[K]) => void): () => void {
        let set = this.listeners.get(event);
        if (!set) this.listeners.set(event, (set = new Set()));
        set.add(listener);
        return () => set!.delete(listener);
    }

    private emit<K extends keyof RuntimeEvents>(event: K, ...args: RuntimeEvents[K]): void {
        const set = this.listeners.get(event);
        if (set) for (const l of [...set]) l(...args);
    }

    /** Stops every running component and stops listening to the world. The world is left as it is. */
    /**
     * Makes a copy of a prefab while the game runs: its entities, with new ids, placed as
     * `options` say (default: where the prefab's root is, at the origin). Returns the copy's root.
     * Throws if the project has no prefab of that name.
     */
    spawn(prefab: string, options: SpawnOptions = {}): ThreeEntity {
        const doc = this.prefabs.get(prefab);
        if (!doc) throw new Error(`no prefab called ${prefab}`);
        return this.world.instantiate(prefabCopy(doc, options), { parent: options.parent, newIds: true })[0];
    }

    dispose(): void {
        for (const name of this.kinds.keys()) this.stopKind(name);
        for (const off of this.unsubscribe) off();
        this.listeners.clear();
        this.assets.clear();
    }

    /* ── internals ─────────────────────────────────────────────── */

    private startKind(name: string): void {
        for (const e of this.world.query(name)) this.startOne(name, e);
    }

    private stopKind(name: string): void {
        const map = this.running.get(name);
        if (!map) return;
        for (const [e, component] of [...map]) this.stopOne(name, e, component);
    }

    private startOne(name: string, entity: ThreeEntity): void {
        const kind = this.kinds.get(name);
        if (!kind) return;
        let map = this.running.get(name);
        if (!map) this.running.set(name, (map = new Map()));
        if (map.has(entity)) return;
        const component = entity.userData.components[name];
        if (component === undefined) return;
        map.set(entity, component);
        this.call(kind, 'start', entity, component, 0);
    }

    private stopOne(name: string, entity: ThreeEntity, component?: object): void {
        const map = this.running.get(name);
        const running = map?.get(entity);
        if (!map || running === undefined) return;
        // a replaced component: stop the one that was running, not the new one
        if (component !== undefined && component !== running) return;
        map.delete(entity);
        const kind = this.kinds.get(name);
        if (kind) this.call(kind, 'stop', entity, running, 0);
        this.failed.delete(this.failKey(name, entity));
    }

    private changedOne(entity: ThreeEntity, name: string | undefined, field: string | undefined): void {
        const names = name === undefined ? this.world.componentNames(entity) : [name];
        for (const n of names) {
            const kind = this.kinds.get(n);
            const component = this.running.get(n)?.get(entity);
            if (!kind?.changed || component === undefined) continue;
            const key = this.failKey(n, entity);
            if (this.failed.has(key)) continue;
            try {
                kind.changed(entity, component, this.context(0), name === undefined ? undefined : field);
            } catch (error) {
                this.fail(key, { kind: n, hook: 'changed', entity, error });
            }
        }
    }

    private runHook(hook: 'update' | 'fixedUpdate', dt: number): void {
        const ctx = this.context(dt);
        for (const [name, kind] of this.kinds) {
            const fn = kind[hook];
            const map = this.running.get(name);
            if (!fn || !map) continue;
            for (const [e, component] of [...map]) {
                if (this._mode === 'edit' && (component as { animate?: unknown }).animate === false) continue;
                const key = this.failKey(name, e);
                if (this.failed.has(key)) continue;
                try {
                    fn(e, component, ctx);
                } catch (error) {
                    this.fail(key, { kind: name, hook, entity: e, error });
                }
            }
        }
    }

    private runSystems(hook: 'update' | 'fixedUpdate', dt: number): void {
        const ctx = this.context(dt);
        for (const s of [...this.systems]) {
            const fn = s[hook];
            if (!fn || s.enabled === false || (this._mode === 'edit' && s.animate === false) || this.failed.has(s)) continue;
            try {
                fn.call(s, this.world.query(...(s.query ?? [])), ctx);
            } catch (error) {
                this.fail(s, { kind: 'system', hook, error });
            }
        }
    }

    private call(kind: ComponentKind, hook: 'start' | 'stop', entity: ThreeEntity, component: object, dt: number): void {
        const fn = kind[hook];
        if (!fn) return;
        const name = kind.type.schema.name;
        const key = this.failKey(name, entity);
        if (hook === 'start' && this.failed.has(key)) return;
        try {
            fn(entity, component, this.context(dt));
        } catch (error) {
            this.fail(key, { kind: name, hook, entity, error });
        }
    }

    // one object per (kind, entity), so `failed` can hold it
    private readonly failKeys = new Map<string, WeakMap<ThreeEntity, object>>();
    private failKey(name: string, entity: ThreeEntity): object {
        let byEntity = this.failKeys.get(name);
        if (!byEntity) this.failKeys.set(name, (byEntity = new WeakMap()));
        let key = byEntity.get(entity);
        if (!key) byEntity.set(entity, (key = { kind: name }));
        return key;
    }

    private fail(key: object, error: RuntimeError): void {
        this.failed.add(key);
        if (this.listeners.get('error')?.size) this.emit('error', error);
        else console.error(`[engine] ${error.kind}.${error.hook}${error.entity ? ` on "${error.entity.name || error.entity.uuid}"` : ''}:`, error.error);
    }
}
