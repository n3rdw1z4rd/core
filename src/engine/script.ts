import { defineComponent, type FieldDef, type FieldType } from '../three/schema';
import type { ComponentHooks, ComponentKind } from './kinds';
import type { Runtime } from './runtime';

/**
 * Script components: a component type written as a plain ES module, compiled at run time, so a
 * project carries its scripts as source and an exported game needs no build step.
 *
 * ```js
 * export const description = 'Spins the entity.';   // optional
 * export const fields = {
 *     speed: { type: 'number', default: 1, min: 0 },
 *     axis: { type: 'enum', options: ['x', 'y', 'z'], default: 'y' },
 * };
 * export function update(entity, self, ctx) {
 *     entity.rotation[self.axis] += self.speed * ctx.dt;
 * }
 * // also: start, fixedUpdate, changed(entity, self, ctx, field), stop, and in play mode
 * // collisionStart(entity, self, ctx, event) and collisionEnd (see CollisionEvent)
 * ```
 *
 * Every component also gets an `animate` field from the runtime (a field of that name is
 * refused): turned off, its `update` and `fixedUpdate` wait for play mode.
 *
 * The module is imported from a `data:` URL, so it can't import other modules: three.js math
 * classes come in as `ctx.three`, and the world as `ctx.world`. Scripts run with the page's
 * privileges: only run projects you trust.
 *
 * @module
 */

const FIELD_TYPES: readonly FieldType[] = ['number', 'boolean', 'string', 'color', 'vec2', 'vec3', 'enum', 'entity', 'asset'];
const HOOKS = ['start', 'update', 'fixedUpdate', 'changed', 'stop', 'collisionStart', 'collisionEnd'] as const;

/**
 * A script that couldn't be compiled: a syntax error, a bad export, or a module that threw.
 *
 * @category Engine
 */
export class ScriptError extends Error {
    constructor(readonly component: string, message: string, options?: { cause?: unknown }) {
        super(`script component "${component}": ${message}`, options);
        this.name = 'ScriptError';
    }
}

/** Component names are identifiers: they're the keys components are saved under. */
const NAME = /^[A-Za-z_$][\w$]*$/;

/**
 * Compiles a script component's source into a kind (not yet defined in any runtime: see
 * {@link Runtime.defineScript}). Throws a {@link ScriptError} if it doesn't compile or its
 * exports are wrong.
 *
 * @category Engine
 */
export async function compileScript(runtime: Runtime, name: string, source: string): Promise<ComponentKind> {
    if (!NAME.test(name)) throw new ScriptError(name, 'the name must be an identifier (letters, digits, _ and $; not starting with a digit)');
    const kind = runtime.kind(name);
    if (kind && kind.origin !== 'script') throw new ScriptError(name, `a ${kind.origin} component already has this name`);

    let mod: Record<string, unknown>;
    try {
        const url = `data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`;
        mod = await import(/* @vite-ignore */ url);
    } catch (error) {
        throw new ScriptError(name, error instanceof Error ? error.message : String(error), { cause: error });
    }

    const fields = (mod.fields ?? {}) as Record<string, FieldDef>;
    if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) throw new ScriptError(name, '"fields" must be an object of field definitions');
    for (const [key, def] of Object.entries(fields)) {
        if (key === 'animate') throw new ScriptError(name, 'field "animate": the engine adds this field to every component; use another name');
        if (!def || !FIELD_TYPES.includes(def.type)) {
            throw new ScriptError(name, `field "${key}": "type" must be one of ${FIELD_TYPES.join(', ')}`);
        }
        if (def.type === 'enum' && !(Array.isArray(def.options) && def.options.length)) {
            throw new ScriptError(name, `field "${key}": an enum needs "options"`);
        }
    }

    const hooks: ComponentHooks = {};
    for (const h of HOOKS) {
        const fn = mod[h];
        if (fn === undefined) continue;
        if (typeof fn !== 'function') throw new ScriptError(name, `"${h}" must be a function`);
        (hooks as Record<string, unknown>)[h] = fn;
    }

    return {
        type: defineComponent(name, fields, null),
        origin: 'script',
        description: typeof mod.description === 'string' ? mod.description : undefined,
        source,
        ...hooks,
    };
}

/** A new script component's starting source. @category Engine */
export const SCRIPT_TEMPLATE = `// A component: fields saved with the scene, and hooks the engine calls.
// In the editor its update runs while you edit, too, unless you untick "Animate" on the
// component; in play mode it always runs.

export const fields = {
    speed: { type: 'number', default: 1, min: 0, step: 0.1 },
};

// entity: the three.js object (position, rotation, scale...); self: this component's fields;
// ctx: dt, time, input, world, physics, three (Vector3, Quaternion, Color...)
export function update(entity, self, ctx) {
    entity.rotation.y += self.speed * ctx.dt;
}

// export function start(entity, self, ctx) {}
// export function fixedUpdate(entity, self, ctx) {}
// export function changed(entity, self, ctx, field) {}
// export function stop(entity, self, ctx) {}
// with a RigidBody or Collider, in play mode: event.other is what it hit
// export function collisionStart(entity, self, ctx, event) {}
// export function collisionEnd(entity, self, ctx, event) {}
`;
