import { Signal } from '../signal';
import { bindingLabel, bindingsEqual, type Binding } from '../input/bindings';
import type { ActionMapJSON } from '../input/action-map';
import { InputActionMap } from '../input/input-action-map';
import { unmount } from '../smoke-ui/cleanup';
import { Icon } from '../smoke-ui/components/Icon';
import { Select } from '../smoke-ui/components/Menu';
import { NumberField } from '../smoke-ui/components/NumberField';
import { Row } from '../smoke-ui/components/Row';
import { Section } from '../smoke-ui/components/Section';
import { Sheet } from '../smoke-ui/components/Sheet';
import { Slider } from '../smoke-ui/components/Slider';
import { Tabs } from '../smoke-ui/components/Tabs';
import { Toggle } from '../smoke-ui/components/Toggle';
import type { ProjectDoc, ProjectSettings } from '../engine/project';
import { defaultPhysics } from '../engine/physics';
import type { EditorSession } from './session';
import type { Viewport } from './viewport';

/* ── editor preferences ────────────────────────────────────────── */

/**
 * The editor's own settings, kept in this browser (or desktop app), not in projects.
 *
 * @category Editor
 */
export interface EditorPrefs {
    /** fly speed, world units per second */
    flySpeed: number;
    /** mouse-look speed, 1 normal */
    lookSensitivity: number;
    invertY: boolean;
    showGrid: boolean;
    showColliders: boolean;
}

const PREFS_KEY = 'n3rdw1z4rd-editor-prefs';
const DEFAULT_PREFS: EditorPrefs = { flySpeed: 6, lookSensitivity: 1, invertY: false, showGrid: true, showColliders: true };

/** The saved editor settings, with defaults for anything unset. @category Editor */
export function loadPrefs(): EditorPrefs {
    try {
        return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') };
    } catch {
        return { ...DEFAULT_PREFS };
    }
}

/**
 * Sets the viewport from the saved editor settings, and saves them whenever they change (the
 * wheel's fly speed included). Returns a function that stops saving.
 *
 * @category Editor
 */
export function bindPrefs(viewport: Viewport): () => void {
    const prefs = loadPrefs();
    const signals = {
        flySpeed: viewport.flySpeed,
        lookSensitivity: viewport.lookSensitivity,
        invertY: viewport.invertY,
        showGrid: viewport.showGrid,
        showColliders: viewport.showColliders,
    } as const;
    for (const [k, s] of Object.entries(signals)) (s as Signal<unknown>).set(prefs[k as keyof EditorPrefs]);
    let queued = 0;
    const save = () => {
        clearTimeout(queued);
        queued = window.setTimeout(() => {
            const out = Object.fromEntries(Object.entries(signals).map(([k, s]) => [k, (s as Signal<unknown>).get()]));
            try {
                localStorage.setItem(PREFS_KEY, JSON.stringify(out));
            } catch { /* storage full or blocked: the settings just aren't kept */ }
        }, 200);
    };
    const offs = Object.values(signals).map((s) => (s as Signal<unknown>).subscribe(save));
    return () => {
        clearTimeout(queued);
        for (const off of offs) off();
    };
}

/* ── binding capture ───────────────────────────────────────────── */

/**
 * Waits for the next key, mouse button, wheel turn or gamepad input, and resolves with its
 * binding; null on Escape or `cancel`.
 *
 * @category Editor
 */
export function captureBinding(signal?: AbortSignal): Promise<Binding | null> {
    const map = new InputActionMap({ defaults: false, updateOnInput: true, preventContextMenu: false });
    let frame = 0;
    const poll = () => {
        map.update();
        frame = requestAnimationFrame(poll);
    };
    frame = requestAnimationFrame(poll);
    const done = map.captureBinding({ types: ['key', 'mouse', 'wheel', 'pad', 'padAxis'] });
    signal?.addEventListener('abort', () => map.cancelCapture());
    return done.finally(() => {
        cancelAnimationFrame(frame);
        map.dispose();
    });
}

/* ── the modal ─────────────────────────────────────────────────── */

/** A signal that calls `on` for each change after the first value. */
function watched<T>(initial: T, on: (v: T) => void): Signal<T> {
    const s = new Signal(initial);
    let first = true;
    s.subscribe((v) => {
        if (!first) on(v);
        first = false;
    });
    return s;
}
const num = watched<number>;
const flag = watched<boolean>;

/** set while a binding is being captured: Escape then cancels the capture, not the dialog */
let capturingNow = false;

function textInput(value: string, commit: (v: string) => void, label: string): HTMLInputElement {
    const input = document.createElement('input');
    input.className = 'editor-text';
    input.value = value;
    input.setAttribute('aria-label', label);
    input.addEventListener('change', () => commit(input.value));
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') input.blur();
        e.stopPropagation();
    });
    return input;
}

/** Which tab the settings open on. @category Editor */
export type SettingsTab = 'editor' | 'general' | 'rendering' | 'physics' | 'input';

/**
 * Opens the settings: the editor's own (camera, grid), and the open project's (name, start scene,
 * background, fog, shadows, the input map). Project changes apply at once and are saved with the
 * project.
 *
 * @category Editor
 */
export function openSettings(session: EditorSession, viewport: Viewport, tab: SettingsTab = 'editor', options: { version?: string; clearRecent?: () => void } = {}): HTMLDialogElement {
    // (while a binding is captured, a click on the shade or Escape is the input, and mustn't close it)
    const open = new (class extends Signal<boolean> {
        override set(v: boolean) {
            if (!v && capturingNow) return;
            super.set(v);
        }
    })(true);
    const project = session.project.get();
    const setDoc = (change: (doc: ProjectDoc) => ProjectDoc) => session.updateProject(change);
    const setSettings = (change: Partial<ProjectSettings>) => setDoc((d) => ({ ...d, settings: { ...d.settings, ...change } }));
    const noProject = () => <p className="editor-note">Open a project to change its settings.</p>;

    /* the editor */
    const editorPage = (
        <div className="editor-settings-page">
            <Section title="Camera">
                <NumberField label="Fly speed" signal={viewport.flySpeed} min={0.5} max={200} step={0.5} width="7em" />
                <Slider label="Look sensitivity" signal={viewport.lookSensitivity} min={0.2} max={3} step={0.1} />
                <Toggle label="Invert look up/down" signal={viewport.invertY} />
            </Section>
            <Section title="View">
                <Toggle label="Show the grid" signal={viewport.showGrid} />
                <Toggle label="Show colliders" signal={viewport.showColliders} />
            </Section>
            <Section title="Recent projects">
                <button type="button" className="editor-button" onClick={() => options.clearRecent?.()}>Clear the list</button>
            </Section>
            {options.version ? <p className="editor-note">Version {options.version}</p> : ''}
        </div>
    );

    /* general */
    const generalPage = (() => {
        if (!project) return noProject();
        const doc = project.doc;
        const scenes = doc.scenes.map((s) => ({ value: s, label: s.replace(/^scenes\//, '').replace(/\.scene\.json$/, '') }));
        const start = new Signal(doc.startScene);
        start.subscribe((v) => v !== doc.startScene && setDoc((d) => ({ ...d, startScene: v })));
        return (
            <div className="editor-settings-page">
                <Row label="Name">{textInput(doc.name, (v) => v.trim() && setDoc((d) => ({ ...d, name: v.trim() })), 'Name')}</Row>
                <Row label="Start scene"><Select options={scenes} signal={start} label="Start scene" /></Row>
            </div>
        );
    })();

    /* rendering */
    const renderingPage = (() => {
        if (!project) return noProject();
        const s = project.doc.settings;
        const color = (value: string, on: (v: string) => void, label: string) => {
            const input = document.createElement('input');
            input.type = 'color';
            input.className = 'editor-color';
            input.value = value;
            input.setAttribute('aria-label', label);
            input.addEventListener('input', () => on(input.value));
            return input;
        };
        let fog = s.fog ?? { color: s.background, near: 10, far: 60 };
        const fogOn = flag(!!s.fog, (on) => {
            fogRows.hidden = !on;
            setSettings({ fog: on ? fog : null });
        });
        const setFog = (change: Partial<typeof fog>) => {
            fog = { ...fog, ...change };
            if (fogOn.get()) setSettings({ fog });
        };
        const fogRows = (
            <div>
                <Row label="Fog colour">{color(fog.color, (v) => setFog({ color: v }), 'Fog colour')}</Row>
                <NumberField label="Fog starts at" signal={num(fog.near, (v) => setFog({ near: v }))} min={0} step={1} width="7em" />
                <NumberField label="Fog is full at" signal={num(fog.far, (v) => setFog({ far: v }))} min={0} step={1} width="7em" />
            </div>
        ) as HTMLElement;
        fogRows.hidden = !s.fog;
        return (
            <div className="editor-settings-page">
                <Row label="Background">{color(s.background, (v) => setSettings({ background: v }), 'Background')}</Row>
                <Toggle label="Fog" signal={fogOn} />
                {fogRows}
                <Toggle label="Shadows" signal={flag(s.shadows, (v) => setSettings({ shadows: v }))} />
                <NumberField label="Highest pixel ratio" signal={num(s.maxPixelRatio ?? 2, (v) => setSettings({ maxPixelRatio: v }))} min={0.5} max={4} step={0.25} width="7em" />
            </div>
        );
    })();

    /* physics */
    const physicsPage = (() => {
        if (!project) return noProject();
        const current = () => ({ ...defaultPhysics(), ...session.project.get()?.doc.settings.physics });
        let gravity = { ...current().gravity };
        const setGravity = (axis: 'x' | 'y' | 'z', v: number) => {
            gravity = { ...gravity, [axis]: v };
            setSettings({ physics: { ...current(), gravity } });
        };
        const dimension = new Signal<string>(current().dimension);
        const zRow = <NumberField label="Gravity Z" signal={num(gravity.z, (v) => setGravity('z', v))} step={0.1} width="7em" /> as HTMLElement;
        zRow.hidden = dimension.get() === '2d';
        dimension.subscribe((v) => {
            zRow.hidden = v === '2d';
            if (v !== current().dimension) setSettings({ physics: { ...current(), dimension: v === '2d' ? '2d' : '3d' } });
        });
        return (
            <div className="editor-settings-page">
                <Row label="Physics">
                    <Select options={[{ value: '3d', label: '3D' }, { value: '2d', label: '2D (on the X–Y plane)' }]} signal={dimension} label="Physics" />
                </Row>
                <p className="editor-note">In 2D, bodies move on the X–Y plane and turn about Z only, and shapes are their outlines on that plane. Use it with an orthographic camera looking down −Z.</p>
                <p className="editor-note">Gravity, in metres per second². Earth's is 9.81 down (Y −9.81). A body's gravity scale multiplies it.</p>
                <NumberField label="Gravity X" signal={num(gravity.x, (v) => setGravity('x', v))} step={0.1} width="7em" />
                <NumberField label="Gravity Y" signal={num(gravity.y, (v) => setGravity('y', v))} step={0.1} width="7em" />
                {zRow}
            </div>
        );
    })();

    /* input */
    const inputPage = project ? inputMapEditor(session) : noProject();

    const tabs = (
        <Tabs selected={new Signal<string>(tab)} pages={[
            { id: 'editor', label: 'Editor', content: editorPage },
            { id: 'general', label: 'Project', content: generalPage },
            { id: 'rendering', label: 'Rendering', content: renderingPage },
            { id: 'physics', label: 'Physics', content: physicsPage },
            { id: 'input', label: 'Input', content: inputPage },
        ]} />
    );
    const sheet = <Sheet title="Settings" open={open} width="44rem">{tabs}</Sheet> as HTMLDialogElement;
    sheet.classList.add('editor-settings');
    sheet.addEventListener('cancel', (e) => {
        if (capturingNow) e.preventDefault();
    });
    open.subscribe((on) => {
        if (!on) queueMicrotask(() => unmount(sheet));
    });
    return sheet;
}

/** The input map editor: actions, their bindings (press a key to add one), deadzone and repeat. */
function inputMapEditor(session: EditorSession): HTMLElement {
    const list = <div className="editor-actions" /> as HTMLElement;
    const actions = (): ActionMapJSON => session.project.get()?.doc.settings.input ?? {};
    const save = (json: ActionMapJSON) => session.updateProject((d) => ({ ...d, settings: { ...d.settings, input: json } }));
    let capturing: AbortController | null = null;

    const render = () => {
        for (const c of [...list.childNodes]) unmount(c);
        const json = actions();
        const names = Object.keys(json);
        if (!names.length) list.append(<p className="editor-note">No actions yet. Scripts read them through <code>ctx.input</code>, e.g. <code>ctx.input.isActionPressed('jump')</code>.</p>);
        for (const name of names) list.append(actionRow(name, json[name]));
    };

    const update = (name: string, change: (a: ActionMapJSON[string]) => ActionMapJSON[string] | null, rename?: string) => {
        const out: ActionMapJSON = {};
        for (const [n, a] of Object.entries(actions())) {
            if (n !== name) {
                out[n] = a;
                continue;
            }
            const next = change(structuredClone(a));
            if (next) out[rename ?? n] = next;
        }
        save(out);
        render();
    };

    const actionRow = (name: string, action: ActionMapJSON[string]): Node => {
        const chips = action.bindings.map((b) => (
            <span className="editor-chip">
                {bindingLabel(b)}
                <button type="button" title="Remove this binding" aria-label={`Remove ${bindingLabel(b)}`}
                    onClick={() => update(name, (a) => ({ ...a, bindings: a.bindings.filter((x) => !bindingsEqual(x, b)) }))}>×</button>
            </span>
        ));
        const add = <button type="button" className="editor-button">+ Add binding</button> as HTMLButtonElement;
        add.addEventListener('click', async () => {
            capturing?.abort();
            const abort = (capturing = new AbortController());
            add.textContent = 'Press a key, button or stick… (Esc cancels)';
            add.classList.add('editor-capturing');
            capturingNow = true;
            const binding = await captureBinding(abort.signal);
            // (after the dialog's own handling of this press: an Escape that cancelled must not close it too)
            setTimeout(() => (capturingNow = false));
            if (capturing === abort) capturing = null;
            add.classList.remove('editor-capturing');
            add.textContent = '+ Add binding';
            if (!binding) return;
            update(name, (a) => (a.bindings.some((x) => bindingsEqual(x, binding)) ? a : { ...a, bindings: [...a.bindings, binding] }));
        });
        const rename = textInput(name, (v) => {
            const next = v.trim();
            if (!next || next === name) return;
            if (actions()[next]) {
                rename.value = name;
                return;
            }
            update(name, (a) => a, next);
        }, 'Action name');
        const repeat = flag(!!action.repeat, (on) => update(name, (a) => {
            const next = { ...a };
            if (on) next.repeat = { delay: 400, interval: 100 };
            else delete next.repeat;
            return next;
        }));
        return (
            <div className="editor-action">
                <div className="editor-action-head">
                    {rename}
                    <button type="button" className="editor-icon-button" title={`Remove ${name}`} onClick={() => update(name, () => null)}><Icon name="trash" /></button>
                </div>
                <div className="editor-chips">{chips}{add}</div>
                <div className="editor-action-options">
                    <NumberField label="Deadzone" signal={num(action.deadzone, (v) => update(name, (a) => ({ ...a, deadzone: v })))} min={0} max={0.95} step={0.05} width="5em" />
                    <Toggle label="Repeat while held" signal={repeat} />
                </div>
            </div>
        );
    };

    const addAction = () => {
        const json = actions();
        let n = 1;
        while (json[`action${n}`]) n++;
        save({ ...json, [`action${n}`]: { deadzone: 0.2, bindings: [] } });
        render();
        list.querySelector<HTMLInputElement>('.editor-action:last-child input')?.select();
    };

    render();
    return (
        <div className="editor-settings-page">
            {list}
            <button type="button" className="editor-button" onClick={addAction}>+ Add action</button>
        </div>
    ) as HTMLElement;
}
