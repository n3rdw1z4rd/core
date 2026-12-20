import { addNode, connect, createGraph, getNode, linkInto, NodeRegistry, normalizeGraph, type GraphDoc, type GraphNode, type NodeSpec } from '../graph';

/**
 * A script component's other view: a node graph. Both views are the same component.
 *
 * - {@link graphToScript} turns a graph into a script module (what runs, and what the code view
 *   shows), with the graph kept in a comment at its end, so the graph opens again exactly.
 * - {@link scriptToGraph} turns code into a graph, when the code only does what the nodes can:
 *   fields; reading time, input, the transform and fields; physics (velocity, a ray, touching);
 *   maths, comparisons and `if`; setting the transform and fields, and pushing a body. Anything
 *   else is refused with what it couldn't show.
 * - {@link graphOfScript} picks: the kept graph if the code is still what it made, else the code
 *   turned into a graph.
 *
 * The graph runs once per update (the component's `update` hook), with `entity`, `self` and `ctx`
 * as in a script.
 *
 * @module
 */

/* ── the nodes ─────────────────────────────────────────────────── */

const MATH_OPS = ['+', '−', '×', '÷', 'min', 'max', 'power', 'remainder'] as const;
const FUNCTIONS = ['sin', 'cos', 'tan', 'abs', 'floor', 'ceil', 'round', 'sqrt', 'negate'] as const;
const COMPARE_OPS = ['<', '>', '≤', '≥', '=', '≠'] as const;
const PARTS = ['position', 'rotation', 'scale'] as const;
const AXES = ['x', 'y', 'z'] as const;
const MODES = ['set to', 'add', 'subtract', 'multiply by'] as const;
/** the Ray node's directions, in world space */
const RAY_DIRECTIONS: Record<string, [number, number, number]> = {
    down: [0, -1, 0], up: [0, 1, 0], '+x': [1, 0, 0], '−x': [-1, 0, 0], '+z': [0, 0, 1], '−z': [0, 0, -1],
};
const PUSHES = ['kick (impulse)', 'set velocity'] as const;
const vecCode = (x: string, y: string, z: string) => `{ x: ${x}, y: ${y}, z: ${z} }`;

const noRun = () => ({});

/**
 * The node types of the graph view. `actions` are the project's input actions, for the Input
 * node's dropdown.
 *
 * @category Engine
 */
export function visualNodes(actions: readonly string[] = []): NodeSpec[] {
    const actionList = actions.length ? [...actions] : [''];
    return [
        // ── values
        { type: 'value/number', title: 'Number', category: 'value', description: 'A number.', params: { value: { type: 'number', default: 0, step: 0.1 } }, outputs: { value: 'number' }, run: noRun },
        { type: 'value/text', title: 'Text', category: 'value', description: 'A word, e.g. to compare with a choice field.', params: { text: { type: 'string', default: '' } }, outputs: { value: 'string' }, run: noRun },
        { type: 'value/yes-no', title: 'Yes/No', category: 'value', description: 'Yes (true) or no (false).', params: { value: { type: 'boolean', default: true } }, outputs: { value: 'boolean' }, run: noRun },
        // ── fields: each one is a setting of the component, shown in the inspector
        {
            type: 'field/number', title: 'Number field', category: 'field',
            description: 'A setting of the component, shown in the inspector, and its value.',
            params: { name: { type: 'string', default: 'speed' }, default: { type: 'number', default: 1, step: 0.1 }, step: { type: 'number', default: 0.1, step: 0.01 }, min: { type: 'string', default: '' }, max: { type: 'string', default: '' } },
            outputs: { value: 'number' }, run: noRun,
        },
        {
            type: 'field/toggle', title: 'On/off field', category: 'field',
            description: 'A setting that is on or off, shown in the inspector, and its value.',
            params: { name: { type: 'string', default: 'enabled' }, default: { type: 'boolean', default: true } },
            outputs: { value: 'boolean' }, run: noRun,
        },
        {
            type: 'field/choice', title: 'Choice field', category: 'field',
            description: 'A setting with a few choices (comma separated), shown in the inspector, and the one picked.',
            params: { name: { type: 'string', default: 'axis' }, choices: { type: 'string', default: 'x, y, z' }, default: { type: 'string', default: 'y' } },
            outputs: { value: 'string' }, run: noRun,
        },
        // ── the game
        { type: 'game/time', title: 'Time', category: 'game', description: 'Seconds since the game started, and since the last frame (multiply a speed by it).', outputs: { 'frame time': 'number', time: 'number' }, run: noRun },
        {
            type: 'game/input', title: 'Input', category: 'game',
            description: 'One of the project\'s input actions: pressed this frame, held, let go this frame, and how far (0 to 1, for sticks and triggers).',
            params: { action: { type: 'enum', options: actionList, default: actionList[0] } },
            outputs: { pressed: 'boolean', held: 'boolean', released: 'boolean', amount: 'number' }, run: noRun,
        },
        {
            type: 'game/transform', title: 'Get transform', category: 'game', description: 'The entity\'s position, rotation (radians) or scale.',
            params: { part: { type: 'enum', options: [...PARTS], default: 'position' } }, outputs: { x: 'number', y: 'number', z: 'number' }, run: noRun,
        },
        // ── maths
        {
            type: 'game/velocity', title: 'Get velocity', category: 'game', description: 'How fast the entity\'s RigidBody is moving, in metres per second along each axis (0 without one, and while editing).',
            outputs: { x: 'number', y: 'number', z: 'number' }, run: noRun,
        },
        {
            type: 'game/ray', title: 'Ray', category: 'game',
            description: 'Whether something with a Collider is within a distance of the entity in one direction (down: standing on the ground), and how far it is. The entity\'s own body is skipped.',
            inputs: { distance: { type: 'number', default: 1 } }, params: { direction: { type: 'enum', options: Object.keys(RAY_DIRECTIONS), default: 'down' } },
            outputs: { hit: 'boolean', 'how far': 'number' }, run: noRun,
        },
        {
            type: 'game/touching', title: 'Touching', category: 'game', description: 'Whether the entity\'s colliders touch anything right now (in play mode).',
            outputs: { touching: 'boolean' }, run: noRun,
        },
        {
            type: 'math/math', title: 'Math', category: 'math', description: 'Two numbers combined.',
            inputs: { a: { type: 'number', default: 0 }, b: { type: 'number', default: 1 } }, params: { op: { type: 'enum', options: [...MATH_OPS], default: '×' } },
            outputs: { result: 'number' }, run: noRun,
        },
        {
            type: 'math/function', title: 'Function', category: 'math', description: 'sin, cos, abs, round… of a number.',
            inputs: { x: { type: 'number', default: 0 } }, params: { fn: { type: 'enum', options: [...FUNCTIONS], default: 'sin' } },
            outputs: { result: 'number' }, run: noRun,
        },
        {
            type: 'math/clamp', title: 'Clamp', category: 'math', description: 'Keeps a number between a lowest and a highest.',
            inputs: { value: { type: 'number', default: 0 }, min: { type: 'number', default: 0 }, max: { type: 'number', default: 1 } },
            outputs: { result: 'number' }, run: noRun,
        },
        {
            type: 'math/random', title: 'Random', category: 'math', description: 'A new random number every frame, between min and max.',
            inputs: { min: { type: 'number', default: 0 }, max: { type: 'number', default: 1 } }, outputs: { result: 'number' }, run: noRun,
        },
        // ── logic
        {
            type: 'logic/compare', title: 'Compare', category: 'logic', description: 'Whether a is less than, more than, or the same as b.',
            inputs: { a: { type: 'any' }, b: { type: 'any' } }, params: { op: { type: 'enum', options: [...COMPARE_OPS], default: '=' } },
            outputs: { result: 'boolean' }, run: noRun,
        },
        {
            type: 'logic/and-or', title: 'And/Or', category: 'logic', description: 'Both yes (and), or either yes (or).',
            inputs: { a: { type: 'boolean', default: true }, b: { type: 'boolean', default: true } }, params: { op: { type: 'enum', options: ['and', 'or'], default: 'and' } },
            outputs: { result: 'boolean' }, run: noRun,
        },
        { type: 'logic/not', title: 'Not', category: 'logic', description: 'Yes becomes no, no becomes yes.', inputs: { value: { type: 'boolean', default: false } }, outputs: { result: 'boolean' }, run: noRun },
        {
            type: 'logic/pick', title: 'Pick', category: 'logic', description: 'One value if yes, the other if no.',
            inputs: { if: { type: 'boolean', default: true }, yes: { type: 'any' }, no: { type: 'any' } }, outputs: { result: 'any' }, run: noRun,
        },
        // ── actions: what the component does each frame, top to bottom
        {
            type: 'do/transform', title: 'Change transform', category: 'do',
            description: 'Sets, adds to, subtracts from or multiplies the entity\'s position, rotation (radians) or scale, on one axis. Runs every frame while "when" is yes.',
            inputs: { value: { type: 'number', default: 0 }, when: { type: 'boolean', default: true } },
            params: { part: { type: 'enum', options: [...PARTS], default: 'rotation' }, axis: { type: 'enum', options: [...AXES], default: 'y' }, mode: { type: 'enum', options: [...MODES], default: 'add' } },
            output: true, run: noRun,
        },
        {
            type: 'do/field', title: 'Change field', category: 'do',
            description: 'Sets, adds to, subtracts from or multiplies one of the component\'s fields. Runs every frame while "when" is yes.',
            inputs: { value: { type: 'any' }, when: { type: 'boolean', default: true } },
            params: { name: { type: 'string', default: 'speed' }, mode: { type: 'enum', options: [...MODES], default: 'set to' } },
            output: true, run: noRun,
        },
        {
            type: 'do/push', title: 'Push', category: 'do',
            description: 'Kicks the entity\'s RigidBody (an impulse, e.g. a jump: wire "when" to an input\'s "pressed"), or sets its velocity. Runs every frame while "when" is yes.',
            inputs: { x: { type: 'number', default: 0 }, y: { type: 'number', default: 0 }, z: { type: 'number', default: 0 }, when: { type: 'boolean', default: true } },
            params: { how: { type: 'enum', options: [...PUSHES], default: 'kick (impulse)' } },
            output: true, run: noRun,
        },
    ];
}

/** A registry of the graph view's nodes (for checks and for building graphs). @category Engine */
export function visualRegistry(actions: readonly string[] = []): NodeRegistry {
    const registry = new NodeRegistry();
    for (const spec of visualNodes(actions)) registry.register(spec);
    return registry;
}

/* ── keeping the graph in the script ───────────────────────────── */

const MARK = '/* @graph ';
const END = ' */';

/** A short hash of the code, to tell whether it's still what the graph made. */
function hash(text: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(36);
}

/**
 * A script split into its code and the graph kept at its end: `graph` is null if there's none,
 * and `current` says whether the code is still what that graph made (not edited by hand since).
 *
 * @category Engine
 */
export function splitScript(source: string): { code: string; graph: GraphDoc | null; current: boolean } {
    const at = source.lastIndexOf(MARK);
    if (at < 0 || !source.trimEnd().endsWith(END)) return { code: source, graph: null, current: false };
    const code = source.slice(0, at).replace(/\s+$/, '\n');
    const rest = source.slice(at + MARK.length, source.trimEnd().length - END.length);
    const space = rest.indexOf(' ');
    try {
        const graph = normalizeGraph(JSON.parse(rest.slice(space + 1)));
        return { code, graph, current: rest.slice(0, space) === hash(code) };
    } catch {
        return { code, graph: null, current: false };
    }
}

/** Code with a graph kept at its end, marked as made from (and so matching) that code. @category Engine */
export function joinScript(code: string, graph: GraphDoc): string {
    const clean = code.replace(/\s+$/, '\n');
    return `${clean}\n${MARK}${hash(clean)} ${JSON.stringify(graph).replace(/\*\//g, '*\\/')}${END}\n`;
}

/**
 * Code edited by hand, with the graph kept at the end of `from` (the script it was edited from)
 * put back after it: the graph isn't lost, and {@link splitScript} sees that the code no longer
 * matches it (unless the code is back as the graph made it).
 *
 * @category Engine
 */
export function keepGraph(code: string, from: string): string {
    const at = from.lastIndexOf(MARK);
    if (at < 0 || !from.trimEnd().endsWith(END)) return code;
    return `${code.replace(/\s+$/, '\n')}\n${from.slice(at).trimEnd()}\n`;
}

/** The input actions a graph's Input nodes use. @category Engine */
export function graphActions(graph: GraphDoc): string[] {
    return [...new Set(graph.nodes.filter((n) => n.type === 'game/input').map((n) => String(n.values.action ?? '')).filter(Boolean))];
}

/* ── graph → code ──────────────────────────────────────────────── */

/** precedence: higher binds tighter (as in JavaScript) */
type Expr = { code: string; prec: number };
const PREC = { ternary: 2, or: 3, and: 4, equality: 8, relational: 9, additive: 11, multiplicative: 12, power: 13, unary: 14, call: 18, atom: 20 };

const IDENT = /^[A-Za-z_$][\w$]*$/;
const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const num = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) ? String(n) : '0';
};
const choicesOf = (v: unknown) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/**
 * A graph as a script module: its fields, and an `update` that does its actions, top to bottom.
 * Throws if a field name isn't a valid name. The result doesn't include the kept graph (see
 * {@link joinScript}).
 *
 * @category Engine
 */
export function graphToCode(graph: GraphDoc): string {
    const nodes = graph.nodes;
    const registry = visualRegistry();
    const uses = new Map<string, number>();
    for (const l of graph.links) uses.set(`${l.from.node}:${l.from.port}`, (uses.get(`${l.from.node}:${l.from.port}`) ?? 0) + 1);

    // fields, from the field nodes (one per name)
    const fields: string[] = [];
    const seen = new Set<string>();
    for (const n of [...nodes].sort(byPlace)) {
        if (!n.type.startsWith('field/') || n.disabled) continue;
        const name = String(n.values.name ?? '').trim();
        if (!IDENT.test(name)) throw new Error(`"${name}" can't be a field's name: use letters, digits and _, not starting with a digit`);
        if (name === 'animate') throw new Error('"animate" is the runtime\'s own field: pick another name');
        if (seen.has(name)) continue;
        seen.add(name);
        if (n.type === 'field/number') {
            const parts = [`type: 'number'`, `default: ${num(n.values.default ?? 1)}`];
            if (String(n.values.min ?? '').trim() !== '') parts.push(`min: ${num(n.values.min)}`);
            if (String(n.values.max ?? '').trim() !== '') parts.push(`max: ${num(n.values.max)}`);
            parts.push(`step: ${num(n.values.step ?? 0.1)}`);
            fields.push(`    ${name}: { ${parts.join(', ')} },`);
        } else if (n.type === 'field/toggle') {
            fields.push(`    ${name}: { type: 'boolean', default: ${n.values.default !== false} },`);
        } else {
            const choices = choicesOf(n.values.choices);
            const def = String(n.values.default ?? choices[0] ?? '');
            fields.push(`    ${name}: { type: 'enum', options: [${choices.map(quote).join(', ')}], default: ${quote(def)} },`);
        }
    }

    const consts: string[] = [];
    const named = new Map<string, string>();
    const making = new Set<string>();
    let counter = 0;

    const value = (node: GraphNode, port: string): Expr => {
        // (a disabled node is left out: what it fed is as if unwired)
        const link = linkInto(graph, node.id, port);
        if (link && !getNode(graph, link.from.node)?.disabled) return output(link.from.node, link.from.port);
        const v = node.values[port] ?? registry.get(node.type)?.inputs.find((i) => i.name === port)?.default;
        if (typeof v === 'boolean') return { code: String(v), prec: PREC.atom };
        if (typeof v === 'string') return { code: quote(v), prec: PREC.atom };
        if (v === undefined || v === null) {
            // an unwired 'any' input: nothing to use
            return { code: port === 'when' || port === 'if' ? 'true' : '0', prec: PREC.atom };
        }
        return { code: num(v), prec: Number(v) < 0 ? PREC.unary : PREC.atom };
    };
    const wrap = (e: Expr, prec: number) => (e.prec < prec ? `(${e.code})` : e.code);

    const output = (id: string, port: string): Expr => {
        const key = `${id}:${port}`;
        const known = named.get(key);
        if (known) return { code: known, prec: PREC.atom };
        const node = getNode(graph, id);
        if (!node) return { code: '0', prec: PREC.atom };
        if (making.has(key)) throw new Error('the graph goes round in a loop');
        making.add(key);
        const e = expression(node, port);
        making.delete(key);
        // a value used more than once (that isn't trivial) gets a name of its own
        if ((uses.get(key) ?? 0) > 1 && e.prec < PREC.call) {
            const name = `value${++counter}`;
            consts.push(`    const ${name} = ${e.code};`);
            named.set(key, name);
            return { code: name, prec: PREC.atom };
        }
        return e;
    };

    const binary = (a: Expr, op: string, b: Expr, prec: number, right = false): Expr =>
        ({ code: `${wrap(a, right ? prec + 1 : prec)} ${op} ${wrap(b, right ? prec : prec + 1)}`, prec });

    const expression = (node: GraphNode, port: string): Expr => {
        const v = node.values;
        const action = quote(String(v.action ?? ''));
        switch (node.type) {
            case 'value/number': return { code: num(v.value ?? 0), prec: Number(v.value) < 0 ? PREC.unary : PREC.atom };
            case 'value/text': return { code: quote(String(v.text ?? '')), prec: PREC.atom };
            case 'value/yes-no': return { code: String(v.value !== false), prec: PREC.atom };
            case 'field/number': case 'field/toggle': case 'field/choice': return { code: `self.${String(v.name ?? '').trim()}`, prec: PREC.call };
            case 'game/time': return { code: port === 'time' ? 'ctx.time' : 'ctx.dt', prec: PREC.call };
            case 'game/input':
                if (port === 'amount') return { code: `(ctx.input?.getActionStrength(${action}) ?? 0)`, prec: PREC.atom };
                return { code: `!!ctx.input?.${port === 'pressed' ? 'isActionJustPressed' : port === 'released' ? 'isActionJustReleased' : 'isActionPressed'}(${action})`, prec: PREC.unary };
            case 'game/transform': return { code: `entity.${PARTS.includes(v.part as any) ? v.part : 'position'}.${AXES.includes(port as any) ? port : 'x'}`, prec: PREC.call };
            case 'game/velocity': return { code: `ctx.physics.velocity(entity).${AXES.includes(port as any) ? port : 'x'}`, prec: PREC.call };
            case 'game/ray': {
                const d = RAY_DIRECTIONS[String(v.direction)] ?? RAY_DIRECTIONS.down;
                const call = `ctx.physics.raycast(entity.position, ${vecCode(num(d[0]), num(d[1]), num(d[2]))}, ${value(node, 'distance').code}, { exclude: entity })`;
                if (port === 'how far') return { code: `(${call}?.distance ?? Infinity)`, prec: PREC.atom };
                return { code: `!!${call}`, prec: PREC.unary };
            }
            case 'game/touching': return { code: '!!ctx.physics.touching(entity).length', prec: PREC.unary };
            case 'math/math': {
                const a = value(node, 'a');
                const b = value(node, 'b');
                switch (v.op) {
                    case '+': return binary(a, '+', b, PREC.additive);
                    case '−': return binary(a, '-', b, PREC.additive);
                    case '÷': return binary(a, '/', b, PREC.multiplicative);
                    case 'min': return { code: `Math.min(${a.code}, ${b.code})`, prec: PREC.call };
                    case 'max': return { code: `Math.max(${a.code}, ${b.code})`, prec: PREC.call };
                    case 'power': return binary(a, '**', b, PREC.power, true);
                    case 'remainder': return binary(a, '%', b, PREC.multiplicative);
                    default: return binary(a, '*', b, PREC.multiplicative);
                }
            }
            case 'math/function': {
                const x = value(node, 'x');
                if (v.fn === 'negate') return { code: `-${wrap(x, PREC.unary)}`, prec: PREC.unary };
                const fn = FUNCTIONS.includes(v.fn as any) ? v.fn : 'sin';
                return { code: `Math.${fn}(${x.code})`, prec: PREC.call };
            }
            case 'math/clamp': return { code: `Math.min(Math.max(${value(node, 'value').code}, ${value(node, 'min').code}), ${value(node, 'max').code})`, prec: PREC.call };
            case 'math/random': {
                const lo = value(node, 'min');
                const hi = value(node, 'max');
                if (lo.code === '0' && hi.code === '1') return { code: 'Math.random()', prec: PREC.call };
                return binary(lo, '+', binary({ code: 'Math.random()', prec: PREC.call }, '*', binary(hi, '-', lo, PREC.additive), PREC.multiplicative), PREC.additive);
            }
            case 'logic/compare': {
                const ops: Record<string, [string, number]> = { '<': ['<', PREC.relational], '>': ['>', PREC.relational], '≤': ['<=', PREC.relational], '≥': ['>=', PREC.relational], '≠': ['!==', PREC.equality] };
                const [op, prec] = ops[String(v.op)] ?? ['===', PREC.equality];
                return binary(value(node, 'a'), op, value(node, 'b'), prec);
            }
            case 'logic/and-or': return v.op === 'or' ? binary(value(node, 'a'), '||', value(node, 'b'), PREC.or) : binary(value(node, 'a'), '&&', value(node, 'b'), PREC.and);
            case 'logic/not': return { code: `!${wrap(value(node, 'value'), PREC.unary)}`, prec: PREC.unary };
            case 'logic/pick': return { code: `${wrap(value(node, 'if'), PREC.or)} ? ${wrap(value(node, 'yes'), PREC.ternary)} : ${wrap(value(node, 'no'), PREC.ternary)}`, prec: PREC.ternary };
            default: throw new Error(`the graph has a node this version doesn't know: ${node.type}`);
        }
    };

    const assign = (mode: unknown) => (mode === 'set to' ? '=' : mode === 'subtract' ? '-=' : mode === 'multiply by' ? '*=' : '+=');
    const statements: string[] = [];
    for (const n of [...nodes].filter((x) => x.type.startsWith('do/') && !x.disabled).sort(byPlace)) {
        let target: string;
        if (n.type === 'do/push') {
            const call = n.values.how === 'set velocity' ? 'setVelocity' : 'applyImpulse';
            const line = `ctx.physics.${call}(entity, ${vecCode(value(n, 'x').code, value(n, 'y').code, value(n, 'z').code)});`;
            const when = value(n, 'when');
            statements.push(when.code === 'true' ? `    ${line}` : `    if (${when.code}) ${line}`);
            continue;
        }
        if (n.type === 'do/transform') {
            target = `entity.${PARTS.includes(n.values.part as any) ? n.values.part : 'rotation'}.${AXES.includes(n.values.axis as any) ? n.values.axis : 'y'}`;
        } else {
            const name = String(n.values.name ?? '').trim();
            if (!IDENT.test(name)) throw new Error(`"${name}" isn't a field's name`);
            target = `self.${name}`;
        }
        const val = value(n, 'value');
        const line = `${target} ${assign(n.values.mode)} ${val.code};`;
        const when = value(n, 'when');
        statements.push(when.code === 'true' ? `    ${line}` : `    if (${when.code}) ${line}`);
    }

    const description = String(graph.meta?.description ?? '').trim();
    return [
        '// Made in the graph view: switch to Graph to change it there.',
        ...(description ? [`export const description = ${quote(description)};`, ''] : ['']),
        `export const fields = {`,
        ...fields,
        `};`,
        '',
        'export function update(entity, self, ctx) {',
        ...consts,
        ...statements,
        '}',
        '',
    ].join('\n').replace(/export const fields = \{\n\};/, 'export const fields = {};');
}

/** top to bottom, then left to right */
const byPlace = (a: GraphNode, b: GraphNode) => a.pos[1] - b.pos[1] || a.pos[0] - b.pos[0];

/**
 * A graph as a full script: its code (see {@link graphToCode}) with the graph kept at the end.
 *
 * @category Engine
 */
export function graphToScript(graph: GraphDoc): string {
    return joinScript(graphToCode(graph), graph);
}

/* ── code → graph ──────────────────────────────────────────────── */

/** Code the graph view can't show, and where. @category Engine */
export class GraphConversionError extends Error {
    constructor(message: string, readonly line?: number) {
        super(line ? `line ${line}: ${message}` : message);
        this.name = 'GraphConversionError';
    }
}

type Tok = { t: 'num' | 'str' | 'id' | 'op' | 'eof'; v: string; line: number };

const PUNCT = ['===', '!==', '**=', '...', '?.', '??', '**', '==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '=>', '++', '--',
    '{', '}', '(', ')', '[', ']', ';', ',', '.', '<', '>', '+', '-', '*', '/', '%', '!', '?', ':', '='];

function tokenize(src: string): Tok[] {
    const out: Tok[] = [];
    let i = 0;
    let line = 1;
    while (i < src.length) {
        const c = src[i];
        if (c === '\n') { line++; i++; continue; }
        if (/\s/.test(c)) { i++; continue; }
        if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; continue; }
        if (src.startsWith('/*', i)) {
            const end = src.indexOf('*/', i + 2);
            const stop = end < 0 ? src.length : end + 2;
            for (let k = i; k < stop; k++) if (src[k] === '\n') line++;
            i = stop;
            continue;
        }
        if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
            const m = /^(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(src.slice(i))!;
            out.push({ t: 'num', v: m[0], line });
            i += m[0].length;
            continue;
        }
        if (c === '"' || c === "'") {
            let j = i + 1;
            let s = '';
            while (j < src.length && src[j] !== c) {
                if (src[j] === '\\') { s += ({ n: '\n', t: '\t' } as Record<string, string>)[src[j + 1]] ?? src[j + 1]; j += 2; continue; }
                if (src[j] === '\n') throw new GraphConversionError('a text isn\'t closed', line);
                s += src[j++];
            }
            out.push({ t: 'str', v: s, line });
            i = j + 1;
            continue;
        }
        if (c === '`') throw new GraphConversionError('`template strings` have no node', line);
        if (/[A-Za-z_$]/.test(c)) {
            const m = /^[\w$]+/.exec(src.slice(i))!;
            out.push({ t: 'id', v: m[0], line });
            i += m[0].length;
            continue;
        }
        const p = PUNCT.find((x) => src.startsWith(x, i));
        if (!p) throw new GraphConversionError(`"${c}" has no node`, line);
        out.push({ t: 'op', v: p, line });
        i += p.length;
    }
    out.push({ t: 'eof', v: '', line });
    return out;
}

/** a value while reading code: a literal, or a node's output */
type Val = { lit: number | string | boolean } | { node: string; port: string };

interface FieldInfo { type: 'number' | 'boolean' | 'enum'; def: Record<string, unknown> }

/**
 * Turns a script into a graph, if the code only does what the graph's nodes can. Throws a
 * {@link GraphConversionError} saying what it couldn't show, otherwise. The graph is laid out
 * left to right, its actions top to bottom in the order the code does them.
 *
 * @category Engine
 */
export function codeToGraph(source: string, actions: readonly string[] = []): GraphDoc {
    const toks = tokenize(source);
    let p = 0;
    const peek = (o = 0) => toks[Math.min(p + o, toks.length - 1)];
    const next = () => toks[p++];
    const is = (v: string, o = 0) => { const t = peek(o); return (t.t === 'op' || t.t === 'id') && t.v === v; };
    const eat = (v: string) => {
        if (!is(v)) {
            const t = peek();
            throw new GraphConversionError(t.t === 'eof' ? `expected "${v}" before the end` : `expected "${v}", found "${t.v}"`, t.line);
        }
        return next();
    };
    const fail = (what: string, t = peek()): never => { throw new GraphConversionError(what, t.line); };

    const registry = visualRegistry(actions);
    const graph = createGraph();
    const fields = new Map<string, FieldInfo>();
    const fieldNodes = new Map<string, string>();
    let description = '';
    const shared = new Map<string, Val>(); // one node per thing read (time, a field, an input…)

    const make = (type: string, values: Record<string, unknown> = {}) => addNode(graph, registry.get(type)!, [0, 0], values);
    const link = (from: { node: string; port: string }, to: GraphNode, port: string) => {
        try {
            connect(graph, registry, from, { node: to.id, port });
        } catch (error) {
            const what = registry.get(getNode(graph, from.node)!.type)!.title;
            throw new GraphConversionError(`${what} can't go into ${registry.get(to.type)!.title}'s ${port}: ${error instanceof Error ? error.message : String(error)}`, peek().line);
        }
    };
    const wire = (from: Val, node: GraphNode, port: string) => {
        if ('lit' in from) {
            const def = registry.get(node.type)!.inputs.find((i) => i.name === port)!;
            const lit = from.lit;
            const fits = (def.base === 'number' && typeof lit === 'number') || (def.base === 'boolean' && typeof lit === 'boolean');
            if (fits) { node.values[port] = lit; return; }
            const c = typeof lit === 'number' ? make('value/number', { value: lit }) : typeof lit === 'boolean' ? make('value/yes-no', { value: lit }) : make('value/text', { text: lit });
            link({ node: c.id, port: 'value' }, node, port);
            return;
        }
        link(from, node, port);
    };
    const op = (type: string, values: Record<string, unknown>, inputs: Record<string, Val>, port = 'result'): Val => {
        const n = make(type, values);
        for (const [k, v] of Object.entries(inputs)) wire(v, n, k);
        return { node: n.id, port };
    };

    /* literals: for `fields` */
    const literal = (): unknown => {
        const t = next();
        if (t.t === 'num') return Number(t.v);
        if (t.t === 'str') return t.v;
        if (t.t === 'id' && (t.v === 'true' || t.v === 'false')) return t.v === 'true';
        if (t.t === 'op' && t.v === '-' && peek().t === 'num') return -Number(next().v);
        if (t.t === 'op' && t.v === '[') {
            const items: unknown[] = [];
            while (!is(']')) { items.push(literal()); if (!is(']')) eat(','); }
            eat(']');
            return items;
        }
        if (t.t === 'op' && t.v === '{') {
            const obj: Record<string, unknown> = {};
            while (!is('}')) {
                const k = next();
                if (k.t !== 'id' && k.t !== 'str') fail('expected a name in the object', k);
                eat(':');
                obj[k.v] = literal();
                if (!is('}')) eat(',');
            }
            eat('}');
            return obj;
        }
        return fail(`"${t.v}" can't be shown in the graph's fields`, t);
    };

    /* expressions, for `update` */
    let entityName = 'entity';
    let selfName = 'self';
    let ctxName = 'ctx';
    const locals = new Map<string, Val>();

    const sharedNode = (key: string, makeIt: () => Val): Val => {
        const known = shared.get(key);
        if (known) return known;
        const v = makeIt();
        shared.set(key, v);
        return v;
    };
    const fieldValue = (name: string, t: Tok): Val => {
        const f = fields.get(name);
        if (!f) fail(`${selfName}.${name} isn't one of the fields`, t);
        return { node: fieldNodes.get(name)!, port: 'value' };
    };
    const timeNode = () => sharedNode('time', () => ({ node: make('game/time').id, port: '' }));
    const inputNode = (action: string) => sharedNode(`input:${action}`, () => ({ node: make('game/input', { action }).id, port: '' }));
    const transformNode = (part: string) => sharedNode(`transform:${part}`, () => ({ node: make('game/transform', { part }).id, port: '' }));

    const entityArg = () => {
        const e = next();
        if (e.v !== entityName) fail(`physics in the graph is about the component's own entity (${entityName})`, e);
    };
    /** `{ x: …, y: …, z: … }` (axes in any order; a missing one is 0) */
    const vector = (): Record<'x' | 'y' | 'z', Val> => {
        eat('{');
        const out: Record<'x' | 'y' | 'z', Val> = { x: { lit: 0 }, y: { lit: 0 }, z: { lit: 0 } };
        while (!is('}')) {
            const k = next();
            if (!AXES.includes(k.v as any)) fail(`expected x, y or z, found "${k.v}"`, k);
            eat(':');
            out[k.v as 'x' | 'y' | 'z'] = expr();
            if (!is('}')) eat(',');
        }
        eat('}');
        return out;
    };
    const literalNumber = (v: Val, t: Tok): number => {
        if (!('lit' in v) || typeof v.lit !== 'number') fail('the ray\'s direction has to be written out, e.g. { x: 0, y: -1, z: 0 }', t);
        return (v as { lit: number }).lit;
    };
    /** ctx.physics.velocity(entity).x, .raycast(…), .touching(entity).length (after "ctx.physics") */
    const physicsValue = (at: Tok): Val => {
        eat('.');
        const m = next();
        if (m.v === 'velocity') {
            eat('(');
            entityArg();
            eat(')');
            eat('.');
            const axis = next();
            if (!AXES.includes(axis.v as any)) fail(`${ctxName}.physics.velocity(…).${axis.v} has no node`, axis);
            return { ...sharedNode('velocity', () => ({ node: make('game/velocity').id, port: '' })), port: axis.v };
        }
        if (m.v === 'touching') {
            eat('(');
            entityArg();
            eat(')');
            eat('.');
            const l = next();
            if (l.v !== 'length') fail(`use !!${ctxName}.physics.touching(${entityName}).length`, l);
            return { ...sharedNode('touching', () => ({ node: make('game/touching').id, port: '' })), port: 'touching' };
        }
        if (m.v === 'raycast') {
            eat('(');
            const from = next();
            if (from.v !== entityName) fail(`a ray in the graph starts at the entity: ${entityName}.position`, from);
            eat('.');
            const pos = next();
            if (pos.v !== 'position') fail(`a ray in the graph starts at ${entityName}.position`, pos);
            eat(',');
            const t = peek();
            const d = vector();
            const dir = [literalNumber(d.x, t), literalNumber(d.y, t), literalNumber(d.z, t)];
            const name = Object.entries(RAY_DIRECTIONS).find(([, v]) => v.every((x, i) => x === dir[i]))?.[0];
            if (!name) fail('the ray\'s direction has no node: the graph has down, up, +x, −x, +z and −z', t);
            eat(',');
            const distance = expr();
            if (is(',')) {
                next();
                eat('{');
                const k = next();
                if (k.v !== 'exclude') fail('a ray in the graph skips the entity: { exclude: entity }', k);
                eat(':');
                entityArg();
                eat('}');
            }
            eat(')');
            const node = make('game/ray', { direction: name });
            wire(distance, node, 'distance');
            if (is('?.')) {
                next();
                const d2 = next();
                if (d2.v !== 'distance') fail(`a ray's ?.${d2.v} has no node (?.distance has)`, d2);
                if (is('??')) { next(); next(); }
                return { node: node.id, port: 'how far' };
            }
            return { node: node.id, port: 'hit' };
        }
        return fail(`${ctxName}.physics.${m.v} has no node (velocity, raycast and touching do)`, at);
    };

    const asNode = (v: Val): { node: string; port: string } => {
        if ('node' in v) return v;
        const c = typeof v.lit === 'number' ? make('value/number', { value: v.lit }) : typeof v.lit === 'boolean' ? make('value/yes-no', { value: v.lit }) : make('value/text', { text: v.lit });
        return { node: c.id, port: 'value' };
    };

    const primary = (): Val => {
        const t = next();
        if (t.t === 'num') return { lit: Number(t.v) };
        if (t.t === 'str') return { lit: t.v };
        if (t.t === 'op' && t.v === '(') { const v = expr(); eat(')'); return v; }
        if (t.t !== 'id') return fail(`"${t.v}" has no node`, t);
        if (t.v === 'true' || t.v === 'false') return { lit: t.v === 'true' };
        if (locals.has(t.v)) return locals.get(t.v)!;
        if (t.v === selfName) { eat('.'); const n = next(); return fieldValue(n.v, n); }
        if (t.v === ctxName) {
            if (is('.')) next(); else fail(`only ${ctxName}.dt, ${ctxName}.time, ${ctxName}.input and ${ctxName}.physics have nodes`);
            const n = next();
            if (n.v === 'physics') return physicsValue(n);
            if (n.v === 'dt') return { ...timeNode(), port: 'frame time' };
            if (n.v === 'time') return { ...timeNode(), port: 'time' };
            if (n.v === 'input') {
                if (!is('?.') && !is('.')) fail('use ctx.input?.isActionPressed("action") and so on');
                next();
                const m = next();
                const ports: Record<string, string> = { isActionPressed: 'held', isActionJustPressed: 'pressed', isActionJustReleased: 'released', getActionStrength: 'amount' };
                const port = ports[m.v];
                if (!port) fail(`ctx.input.${m.v} has no node (isActionPressed, isActionJustPressed, isActionJustReleased and getActionStrength do)`, m);
                eat('(');
                const a = next();
                if (a.t !== 'str') fail('the action has to be written as text, e.g. "jump"', a);
                eat(')');
                const v = { ...inputNode(a.v), port };
                if (port === 'amount' && is('??')) { next(); primary(); }
                return v;
            }
            return fail(`${ctxName}.${n.v} has no node`, n);
        }
        if (t.v === entityName) {
            eat('.');
            const part = next();
            if (!PARTS.includes(part.v as any)) fail(`${entityName}.${part.v} has no node (position, rotation and scale do)`, part);
            if (is('[')) fail(`${entityName}.${part.v}[…] has no node: use .x, .y or .z (an "if" per axis)`);
            eat('.');
            const axis = next();
            if (!AXES.includes(axis.v as any)) fail(`${entityName}.${part.v}.${axis.v} has no node`, axis);
            return { ...transformNode(part.v), port: axis.v };
        }
        if (t.v === 'Math') {
            eat('.');
            const n = next();
            if (n.v === 'PI') return { lit: Math.PI };
            eat('(');
            const args: Val[] = [];
            while (!is(')')) { args.push(expr()); if (!is(')')) eat(','); }
            eat(')');
            if ((n.v === 'min' || n.v === 'max') && args.length === 2) return op('math/math', { op: n.v }, { a: args[0], b: args[1] });
            if (n.v === 'pow' && args.length === 2) return op('math/math', { op: 'power' }, { a: args[0], b: args[1] });
            if (n.v === 'random' && args.length === 0) return op('math/random', {}, {});
            if (FUNCTIONS.includes(n.v as any) && n.v !== 'negate' && args.length === 1) return op('math/function', { fn: n.v }, { x: args[0] });
            return fail(`Math.${n.v}(${args.length ? '…' : ''}) has no node`, n);
        }
        return fail(`"${t.v}" isn't something the graph knows (only ${entityName}, ${selfName}, ${ctxName}, Math and names made with const)`, t);
    };

    const unary = (): Val => {
        if (is('!')) {
            next();
            if (is('!')) { next(); return unary(); } // !!x: x, as a yes/no
            const v = unary();
            if ('lit' in v) return { lit: !v.lit };
            return op('logic/not', {}, { value: v });
        }
        if (is('-')) {
            next();
            const v = unary();
            if ('lit' in v && typeof v.lit === 'number') return { lit: -v.lit };
            return op('math/function', { fn: 'negate' }, { x: v });
        }
        if (is('+')) { next(); return unary(); }
        if (is('++') || is('--') || is('typeof') || is('new') || is('await') || is('void') || is('delete')) fail(`"${peek().v}" has no node`);
        return primary();
    };

    const power = (): Val => {
        const a = unary();
        if (is('**')) { next(); return op('math/math', { op: 'power' }, { a, b: power() }); }
        return a;
    };
    const binaryLevel = (nextLevel: () => Val, ops: Record<string, (a: Val, b: Val) => Val>) => (): Val => {
        let a = nextLevel();
        while (peek().t === 'op' && ops[peek().v]) {
            const f = ops[next().v];
            a = f(a, nextLevel());
        }
        return a;
    };
    const math = (o: string) => (a: Val, b: Val) => op('math/math', { op: o }, { a, b });
    const compare = (o: string) => (a: Val, b: Val) => op('logic/compare', { op: o }, { a: asNode(a), b: asNode(b) });
    const multiplicative = binaryLevel(power, { '*': math('×'), '/': math('÷'), '%': math('remainder') });
    const additive = binaryLevel(multiplicative, { '+': math('+'), '-': math('−') });
    const relational = binaryLevel(additive, { '<': compare('<'), '>': compare('>'), '<=': compare('≤'), '>=': compare('≥') });
    const equality = binaryLevel(relational, { '===': compare('='), '==': compare('='), '!==': compare('≠'), '!=': compare('≠') });
    const and = binaryLevel(equality, { '&&': (a, b) => op('logic/and-or', { op: 'and' }, { a, b }) });
    const or = binaryLevel(and, { '||': (a, b) => op('logic/and-or', { op: 'or' }, { a, b }) });
    const expr = (): Val => {
        const c = or();
        if (!is('?')) return c;
        next();
        const yes = expr();
        eat(':');
        const no = expr();
        return op('logic/pick', {}, { if: c, yes: asNode(yes), no: asNode(no) });
    };

    /* statements */
    const actions_: GraphNode[] = [];
    const andAll = (conds: Val[]): Val | null => conds.reduce<Val | null>((acc, c) => (acc ? op('logic/and-or', { op: 'and' }, { a: acc, b: c }) : c), null);

    const statement = (conds: Val[]): void => {
        const t = peek();
        if (is(';')) { next(); return; }
        if (is('{')) { next(); while (!is('}')) statement(conds); eat('}'); return; }
        if (is('const')) {
            next();
            const name = next();
            if (name.t !== 'id') fail('expected a name after const', name);
            eat('=');
            locals.set(name.v, expr());
            if (is(';')) next();
            return;
        }
        if (is('if')) {
            next();
            eat('(');
            const c = expr();
            eat(')');
            statement([...conds, c]);
            if (is('else')) {
                next();
                const not = 'lit' in c ? { lit: !c.lit } : op('logic/not', {}, { value: c });
                statement([...conds, not]);
            }
            return;
        }
        if (t.t === 'id' && t.v === ctxName && is('.', 1) && peek(2).v === 'physics') {
            next(); next(); next();
            eat('.');
            const m = next();
            const how = m.v === 'applyImpulse' ? 'kick (impulse)' : m.v === 'setVelocity' ? 'set velocity' : null;
            if (!how) fail(`${ctxName}.physics.${m.v} can't be shown in the graph (applyImpulse and setVelocity can, as Push)`, m);
            eat('(');
            entityArg();
            eat(',');
            const node = make('do/push', { how });
            const xyz = vector();
            for (const axis of AXES) wire(xyz[axis], node, axis);
            eat(')');
            const when = andAll(conds);
            if (when) wire(when, node, 'when');
            if (is(';')) next();
            actions_.push(node);
            return;
        }
        if (t.t === 'id' && (t.v === entityName || t.v === selfName)) {
            next();
            eat('.');
            let node: GraphNode;
            if (t.v === entityName) {
                const part = next();
                if (!PARTS.includes(part.v as any)) fail(`${entityName}.${part.v} can't be changed in the graph (position, rotation and scale can)`, part);
                if (is('[')) fail(`${entityName}.${part.v}[…] has no node: use .x, .y or .z (an "if" per axis)`);
                eat('.');
                const axis = next();
                if (!AXES.includes(axis.v as any)) fail(`${entityName}.${part.v}.${axis.v} has no node`, axis);
                node = make('do/transform', { part: part.v, axis: axis.v });
            } else {
                const name = next();
                if (!fields.has(name.v)) fail(`${selfName}.${name.v} isn't one of the fields`, name);
                node = make('do/field', { name: name.v });
            }
            const a = next();
            const modes: Record<string, string> = { '=': 'set to', '+=': 'add', '-=': 'subtract', '*=': 'multiply by' };
            if (a.t !== 'op' || !modes[a.v]) fail(a.v === '++' || a.v === '--' ? `"${a.v}" has no node: write += 1` : `expected =, +=, -= or *=, found "${a.v}"`, a);
            node.values.mode = modes[a.v];
            wire(expr(), node, 'value');
            const when = andAll(conds);
            if (when) wire(when, node, 'when');
            if (is(';')) next();
            actions_.push(node);
            return;
        }
        fail(t.t === 'eof' ? 'the code ends too soon' : `"${t.v}" can't be shown in the graph (only const, if, and changing ${entityName}.position/rotation/scale or ${selfName}.<field>)`, t);
    };

    /* the module */
    let sawUpdate = false;
    while (peek().t !== 'eof') {
        if (is(';')) { next(); continue; }
        if (!is('export')) fail(`"${peek().v}" can't be shown in the graph: a graph's script only exports description, fields and update`);
        next();
        if (is('const')) {
            next();
            const name = next();
            eat('=');
            if (name.v === 'description') {
                const v = literal();
                if (typeof v !== 'string') fail('the description has to be text', name);
                description = v as string;
            } else if (name.v === 'fields') {
                const v = literal();
                if (!v || typeof v !== 'object' || Array.isArray(v)) fail('fields has to be an object', name);
                for (const [k, d] of Object.entries(v as Record<string, Record<string, unknown>>)) {
                    const type = d?.type;
                    if (type !== 'number' && type !== 'boolean' && type !== 'enum') fail(`the field ${k} is a ${String(type)}: the graph has number, on/off and choice fields`, name);
                    fields.set(k, { type: type as FieldInfo['type'], def: d });
                }
            } else {
                fail(`export const ${name.v} can't be shown in the graph (description and fields can)`, name);
            }
            if (is(';')) next();
            continue;
        }
        if (is('function')) {
            next();
            const name = next();
            if (name.v !== 'update') fail(`the ${name.v} hook can't be shown in the graph: a graph runs every frame (update)`, name);
            if (sawUpdate) fail('update is written twice', name);
            sawUpdate = true;
            eat('(');
            const params: string[] = [];
            while (!is(')')) { params.push(next().v); if (!is(')')) eat(','); }
            eat(')');
            [entityName = 'entity', selfName = 'self', ctxName = 'ctx'] = params;
            // the fields' nodes, in the order they're declared
            for (const [k, f] of fields) {
                const d = f.def;
                const node = f.type === 'number'
                    ? make('field/number', { name: k, default: Number(d.default ?? 0), step: Number(d.step ?? 0.1), min: d.min === undefined ? '' : String(d.min), max: d.max === undefined ? '' : String(d.max) })
                    : f.type === 'boolean'
                        ? make('field/toggle', { name: k, default: d.default !== false })
                        : make('field/choice', { name: k, choices: (Array.isArray(d.options) ? d.options : []).join(', '), default: String(d.default ?? '') });
                fieldNodes.set(k, node.id);
            }
            eat('{');
            while (!is('}')) statement([]);
            eat('}');
            continue;
        }
        fail(`export ${peek().v} can't be shown in the graph`);
    }
    if (!sawUpdate) {
        for (const [k, f] of fields) {
            const node = make(f.type === 'number' ? 'field/number' : f.type === 'boolean' ? 'field/toggle' : 'field/choice', { name: k });
            fieldNodes.set(k, node.id);
        }
    }

    if (description) graph.meta = { ...graph.meta, description };
    layout(graph, actions_.map((n) => n.id));
    return graph;
}

/** left to right by depth (inputs first), the actions in a column at the right, in order */
function layout(graph: GraphDoc, order: string[]): void {
    const depth = new Map<string, number>();
    const into = new Map<string, string[]>();
    for (const l of graph.links) into.set(l.to.node, [...(into.get(l.to.node) ?? []), l.from.node]);
    const visit = (id: string, seen = new Set<string>()): number => {
        const known = depth.get(id);
        if (known !== undefined) return known;
        if (seen.has(id)) return 0;
        seen.add(id);
        const d = Math.max(-1, ...(into.get(id) ?? []).map((f) => visit(f, seen))) + 1;
        depth.set(id, d);
        return d;
    };
    for (const n of graph.nodes) visit(n.id);
    const last = Math.max(0, ...graph.nodes.filter((n) => !order.includes(n.id)).map((n) => depth.get(n.id)!)) + 1;
    const rows = new Map<number, number>();
    for (const n of graph.nodes) {
        if (order.includes(n.id)) continue;
        const d = depth.get(n.id)!;
        const row = rows.get(d) ?? 0;
        rows.set(d, row + 1);
        n.pos = [d * 240, row * 150];
    }
    order.forEach((id, i) => {
        const n = getNode(graph, id)!;
        n.pos = [last * 240, i * 170];
    });
}

/* ── choosing ──────────────────────────────────────────────────── */

/**
 * The graph of a script: the one kept in it, if the code is still what that graph made; else
 * the code turned into a graph ({@link codeToGraph}, which throws if it can't be). `edited` says
 * that the code was changed by hand since the kept graph made it (`kept` is that older graph).
 *
 * @category Engine
 */
export function graphOfScript(source: string, actions: readonly string[] = []): { graph: GraphDoc; edited: boolean; kept: GraphDoc | null } {
    const { code, graph, current } = splitScript(source);
    if (graph && current) return { graph, edited: false, kept: graph };
    return { graph: codeToGraph(code, actions), edited: !!graph, kept: graph };
}
