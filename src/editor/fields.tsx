import { Signal } from '../signal';
import { onCleanup } from '../smoke-ui/cleanup';
import { NumberField } from '../smoke-ui/components/NumberField';
import { Select } from '../smoke-ui/components/Menu';
import { Row } from '../smoke-ui/components/Row';
import { Toggle } from '../smoke-ui/components/Toggle';
import type { FieldDef } from '../three/schema';
import { FILE_DRAG_TYPE } from './files-panel';

/**
 * One editable value in the inspector: its control, and a `sync` that the inspector calls each
 * frame with the live value, so a field shows what the running game does to it. A change made in
 * the control calls `commit`; a value that `sync` writes doesn't.
 *
 * @category Editor
 */
export interface FieldControl {
    node: Node;
    sync(json: unknown): void;
}

const same = (a: unknown, b: unknown) => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => v === b[i]) : Object.is(a, b));
const round = (v: number) => Math.round(v * 1e4) / 1e4;
const label = (key: string, def?: FieldDef) =>
    def?.label ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

/** A signal that holds a field's value: `commit` runs for the user's changes, not for `sync`'s. */
function bound<T>(initial: T, commit: (v: T) => void): { signal: Signal<T>; sync(v: T): void; node(n: Node): Node } {
    const signal = new Signal(initial);
    let syncing = true;
    const off = signal.subscribe((v) => {
        if (!syncing) commit(v);
    });
    syncing = false;
    return {
        signal,
        sync(v) {
            if (same(v, signal.get())) return;
            syncing = true;
            signal.set(v);
            syncing = false;
        },
        node(n) {
            onCleanup(n, off);
            return n;
        },
    };
}

/** A text input that commits on Enter or blur, and leaves the value alone while it has the focus. */
function textInput(value: string, commit: (v: string) => void, type: 'text' | 'color' = 'text'): { input: HTMLInputElement; sync(v: string): void } {
    const input = document.createElement('input');
    input.type = type;
    input.value = value;
    input.className = type === 'color' ? 'editor-color' : 'editor-text';
    let last = value;
    const done = () => {
        if (input.value === last) return;
        last = input.value;
        commit(input.value);
    };
    input.addEventListener(type === 'color' ? 'input' : 'change', done);
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') input.blur();
        if (e.key === 'Escape') {
            input.value = last;
            input.blur();
        }
        e.stopPropagation();
    });
    return {
        input,
        sync(v) {
            if (document.activeElement === input || v === last) return;
            last = v;
            input.value = v;
        },
    };
}

/** Three number fields for an `[x, y, z]`. */
export function vec3Control(title: string, value: [number, number, number], commit: (v: [number, number, number]) => void, step = 0.1): FieldControl {
    const axes = value.map((v, i) =>
        bound(round(v), (n) => {
            const next = axes.map((a) => a.signal.get()) as [number, number, number];
            next[i] = n;
            commit(next);
        }),
    );
    const node = (
        <div className="editor-vec3">
            <div className="editor-field-title">{title}</div>
            <div className="editor-vec3-row">
                {axes.map((a, i) => a.node(<NumberField label={'xyz'[i]} signal={a.signal} step={step} width="100%" />))}
            </div>
        </div>
    );
    return {
        node,
        sync(json) {
            const v = json as number[];
            if (Array.isArray(v)) axes.forEach((a, i) => a.sync(round(v[i] ?? 0)));
        },
    };
}

/**
 * What an `asset` field offers: the project's assets that match its `accept`, and a way to
 * import one.
 *
 * @category Editor
 */
export interface AssetChoices {
    list(accept: readonly string[] | undefined): string[];
    /** asks for a file, imports it, and returns its path (null if cancelled) */
    import(accept: readonly string[] | undefined): Promise<string | null>;
}

/** One choice in a dropdown. @category Editor */
export interface Choice {
    value: string;
    label: string;
}

const IMPORT = '\u0000import';
const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

function assetControl(name: string, def: FieldDef, json: unknown, commit: (json: unknown) => void, assets: AssetChoices, lock: (n: Node) => Node): FieldControl {
    const accept = def.accept;
    const choices = (current: string): Choice[] => {
        const list = assets.list(accept);
        const out: Choice[] = [{ value: '', label: '(none)' }, ...list.map((p) => ({ value: p, label: fileName(p) }))];
        if (current && !list.includes(current)) out.push({ value: current, label: `${fileName(current)} (missing)` });
        out.push({ value: IMPORT, label: 'Import…' });
        return out;
    };
    let value = String(json ?? '');
    const options = new Signal(choices(value));
    const b = bound(value, (v) => {
        if (v !== IMPORT) {
            value = v;
            return commit(v);
        }
        // put the shown value back, then import: picking the new asset commits it
        queueMicrotask(() => b.sync(value));
        void assets.import(accept).then((path) => {
            options.set(choices(path ?? value));
            if (path && path !== value) {
                value = path;
                b.sync(path);
                commit(path);
            }
        });
    });
    const node = b.node(<Row label={name}><Select options={options} signal={b.signal} label={name} /></Row>) as HTMLElement;
    node.addEventListener('pointerdown', () => options.set(choices(value)), true);
    // a file dragged from the file tree: take it if it's the right kind
    const dropped = (ev: DragEvent): string | null => {
        const path = ev.dataTransfer?.getData(FILE_DRAG_TYPE) ?? '';
        return path && (!accept || accept.some((ext) => path.toLowerCase().endsWith(ext))) ? path : null;
    };
    node.addEventListener('dragover', (ev) => {
        if (!ev.dataTransfer?.types.includes(FILE_DRAG_TYPE)) return;
        ev.preventDefault();
        ev.stopPropagation();
        ev.dataTransfer.dropEffect = 'link';
        node.classList.add('editor-drop-target');
    });
    node.addEventListener('dragleave', () => node.classList.remove('editor-drop-target'));
    node.addEventListener('drop', (ev) => {
        node.classList.remove('editor-drop-target');
        if (!ev.dataTransfer?.types.includes(FILE_DRAG_TYPE)) return;
        ev.preventDefault();
        ev.stopPropagation();
        const path = dropped(ev);
        if (!path || path === value || node.querySelector(':disabled')) return;
        value = path;
        options.set(choices(path));
        b.sync(path);
        commit(path);
    });
    return {
        node: lock(node),
        sync: (v) => {
            const next = String(v ?? '');
            if (next !== value) {
                value = next;
                options.set(choices(next));
            }
            b.sync(next);
        },
    };
}

/**
 * A dropdown of choices that are worked out when it's opened (`list`), e.g. a model's animation
 * clips, which are only known once it has loaded.
 *
 * @category Editor
 */
export function choiceControl(key: string, json: unknown, commit: (json: unknown) => void, list: () => Choice[], def?: FieldDef): FieldControl {
    const name = label(key, def);
    let value = String(json ?? '');
    const choices = () => {
        const out = list();
        if (!out.some((c) => c.value === value)) out.push({ value, label: value ? `${value} (not found)` : '(none)' });
        return out;
    };
    const options = new Signal(choices());
    const b = bound(value, (v) => {
        value = v;
        commit(v);
    });
    const node = b.node(<Row label={name}><Select options={options} signal={b.signal} label={name} /></Row>) as HTMLElement;
    node.addEventListener('pointerdown', () => options.set(choices()), true);
    return {
        node,
        sync: (v) => {
            const next = String(v ?? '');
            if (next !== value) {
                value = next;
                options.set(choices());
            }
            b.sync(next);
        },
    };
}

/**
 * The control for one schema field. `entities` lists the scene's entities, for an `entity` field;
 * `assets` lists the project's assets, for an `asset` field (without it, the path is text).
 *
 * @category Editor
 */
export function fieldControl(
    key: string,
    def: FieldDef,
    json: unknown,
    commit: (json: unknown) => void,
    entities: () => Choice[],
    assets?: AssetChoices,
): FieldControl {
    const name = label(key, def);
    const lock = (n: Node) => {
        if (def.readonly) (n as HTMLElement).classList?.add('editor-readonly');
        return n;
    };
    if (def.type === 'asset' && assets) return assetControl(name, def, json, commit, assets, lock);
    switch (def.type) {
        case 'number': {
            const b = bound(round(Number(json ?? 0)), commit);
            return { node: lock(b.node(<NumberField label={name} signal={b.signal} min={def.min} max={def.max} step={def.step ?? 0.1} width="7em" />)), sync: (v) => b.sync(round(Number(v ?? 0))) };
        }
        case 'boolean': {
            const b = bound(Boolean(json), commit);
            return { node: lock(b.node(<Toggle label={name} signal={b.signal} />)), sync: (v) => b.sync(Boolean(v)) };
        }
        case 'enum': {
            const b = bound(String(json ?? def.options?.[0] ?? ''), commit);
            const options = (def.options ?? []).map((o) => ({ value: o, label: o }));
            return { node: lock(b.node(<Row label={name}><Select options={options} signal={b.signal} label={name} /></Row>)), sync: (v) => b.sync(String(v)) };
        }
        case 'entity': {
            const b = bound(String(json ?? ''), (v) => commit(v || null));
            const options = new Signal([{ value: '', label: '(none)' }, ...entities()]);
            const node = b.node(<Row label={name}><Select options={options} signal={b.signal} label={name} /></Row>) as HTMLElement;
            node.addEventListener('pointerdown', () => options.set([{ value: '', label: '(none)' }, ...entities()]), true);
            return { node: lock(node), sync: (v) => b.sync(String(v ?? '')) };
        }
        case 'color': {
            const t = textInput(String(json ?? '#ffffff'), commit, 'color');
            return { node: lock(<Row label={name}>{t.input}</Row>), sync: (v) => t.sync(String(v)) };
        }
        case 'vec3': {
            const v = (Array.isArray(json) ? json : [0, 0, 0]) as [number, number, number];
            const c = vec3Control(name, v, commit, def.step ?? 0.1);
            lock(c.node);
            return c;
        }
        case 'vec2': {
            const v = (Array.isArray(json) ? json : [0, 0]) as number[];
            const axes = v.slice(0, 2).map((n, i) => bound(round(n), (x) => {
                const next = axes.map((a) => a.signal.get());
                next[i] = x;
                commit(next);
            }));
            const node = (
                <div className="editor-vec3">
                    <div className="editor-field-title">{name}</div>
                    <div className="editor-vec3-row">{axes.map((a, i) => a.node(<NumberField label={'xy'[i]} signal={a.signal} step={def.step ?? 0.1} width="100%" />))}</div>
                </div>
            );
            return { node: lock(node), sync: (j) => Array.isArray(j) && axes.forEach((a, i) => a.sync(round(Number(j[i] ?? 0)))) };
        }
        default: {
            // string, asset, and anything else: edited as text
            const t = textInput(json == null ? '' : typeof json === 'string' ? json : JSON.stringify(json), (s) => {
                if (def.type === 'string' || def.type === 'asset') return commit(s);
                try {
                    commit(JSON.parse(s));
                } catch {
                    commit(s);
                }
            });
            return {
                node: lock(<Row label={name}>{t.input}</Row>),
                sync: (j) => t.sync(j == null ? '' : typeof j === 'string' ? j : JSON.stringify(j)),
            };
        }
    }
}
