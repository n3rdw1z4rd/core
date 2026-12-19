import { Signal } from '../signal';
import { onCleanup, unmount } from '../smoke-ui/cleanup';
import { Icon } from '../smoke-ui/components/Icon';
import { Menu, type MenuEntry } from '../smoke-ui/components/Menu';
import { Section } from '../smoke-ui/components/Section';
import { Toggle } from '../smoke-ui/components/Toggle';
import { fieldToJson, type ComponentType, type FieldDef } from '../three/schema';
import type { ThreeEntity } from '../three/ecs';
import type { Vec3 } from '../three/world';
import { modelAnimations, modelParts } from '../engine/media';
import { choiceControl, fieldControl, vec3Control, type AssetChoices, type FieldControl } from './fields';
import type { EditorSession, TransformKey } from './session';

const DEG = 180 / Math.PI;

/**
 * The inspector: the selected entity's name, transform and components, each field editable, and
 * kept up to date each frame with what the running game does to it. It rebuilds when the
 * selection changes or a component is added or removed.
 *
 * @category Editor
 */
export class Inspector {
    readonly node: HTMLElement;
    private readonly body: HTMLElement;
    private controls: { sync: () => void }[] = [];
    private shape = '';

    constructor(private readonly session: EditorSession) {
        this.body = <div className="editor-inspector-body" /> as HTMLElement;
        this.node = (
            <aside className="editor-inspector" aria-label="Inspector">
                {this.body}
            </aside>
        ) as HTMLElement;
        const rebuild = () => this.rebuild();
        // a new selection opens the inspector; closing it keeps the selection
        onCleanup(this.node, session.selection.subscribe((id) => {
            if (id) this.open.set(true);
            rebuild();
        }));
        onCleanup(this.node, this.open.subscribe(() => this.showOpen()));
        onCleanup(this.node, session.componentsVersion.subscribe(rebuild));
        onCleanup(this.node, session.kindsVersion.subscribe(rebuild));
        onCleanup(this.node, session.treeVersion.subscribe(rebuild));
    }

    /** called to open a script component's source (the editor's script panel) */
    onEditScript: ((name: string) => void) | null = null;
    /** called for Add component → New component… on the entity */
    onNewScript: ((uuid: string) => void) | null = null;
    /** called for the entity menu's Save as prefab… */
    onSavePrefab: ((uuid: string) => void) | null = null;
    /** called for an asset field's Import…: asks for a file, imports it, returns its path */
    onImportAsset: ((accept: readonly string[] | undefined) => Promise<string | null>) | null = null;

    /** Whether the inspector is out (it only shows while something is selected). */
    readonly open = new Signal(false);

    /** Whether it's showing now: open, with something selected. */
    get showing(): boolean {
        return this.open.get() && !!this.session.selected();
    }

    private showOpen(): void {
        this.node.classList.toggle('editor-inspector-open', this.showing);
    }

    /** Copies live values into the fields: call once a frame. */
    sync(): void {
        for (const c of this.controls) c.sync();
    }

    /** What the inspector shows: rebuilt only when this changes, not on every edit. */
    private shapeOf(e: ThreeEntity | undefined): string {
        if (!e) return '';
        // a script edit can change a type's fields: they're part of the shape
        const kinds = Object.keys(e.userData.components).map((name) => {
            const type = this.session.runtime.typeOf(name);
            return `${name}:${type ? Object.keys(type.schema.fields).join('/') : '-'}`;
        });
        return `${e.uuid}|${kinds.join(',')}|${this.session.project.get()?.scene ?? ''}`;
    }

    private rebuild(): void {
        const e = this.session.selected();
        const shape = this.shapeOf(e);
        if (shape === this.shape) return;
        this.shape = shape;
        for (const child of [...this.body.childNodes]) unmount(child);
        this.controls = [];
        this.showOpen();
        if (!e) return;
        this.body.append(this.header(e), this.transform(e), ...this.components(e), this.addMenu(e));
    }

    private header(e: ThreeEntity): Node {
        const s = this.session;
        const name = document.createElement('input');
        name.className = 'editor-name';
        name.value = e.name;
        name.setAttribute('aria-label', 'Name');
        name.addEventListener('change', () => s.rename(e.uuid, name.value));
        name.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') name.blur();
            ev.stopPropagation();
        });
        const visible = new Signal(e.visible);
        onCleanup(name, visible.subscribe((v) => v !== this.session.entity(e.uuid)?.visible && s.setVisible(e.uuid, v)));
        this.controls.push({
            sync: () => {
                const live = s.entity(e.uuid);
                if (!live) return;
                if (document.activeElement !== name && name.value !== live.name) name.value = live.name;
                if (visible.get() !== live.visible) visible.set(live.visible);
            },
        });
        return (
            <div className="editor-inspector-head">
                {name}
                <Toggle label="Visible" signal={visible} />
                <Menu label="Entity" align="end" title="Duplicate, save as a prefab, or delete" items={() => [
                    { label: 'Duplicate', shortcut: 'Ctrl+D', onSelect: () => s.selection.set(s.duplicate(e.uuid)) },
                    { label: 'Save as prefab…', title: 'Save this entity and what is under it, to place copies or spawn them from scripts', onSelect: () => this.onSavePrefab?.(e.uuid) },
                    'separator',
                    { label: 'Delete', shortcut: 'Del', onSelect: () => s.removeEntity(e.uuid) },
                ]} />
                <button type="button" className="editor-icon-button" title="Close (Esc); the entity stays selected" onClick={() => this.open.set(false)}>
                    <Icon name="close" />
                </button>
            </div>
        );
    }

    private transform(e: ThreeEntity): Node {
        const s = this.session;
        const read = (key: TransformKey): Vec3 => {
            const live = s.entity(e.uuid) ?? e;
            if (key === 'rotation') return [live.rotation.x * DEG, live.rotation.y * DEG, live.rotation.z * DEG];
            return live[key].toArray() as Vec3;
        };
        const rows = (['position', 'rotation', 'scale'] as const).map((key) => {
            const title = key === 'rotation' ? 'Rotation (°)' : key[0].toUpperCase() + key.slice(1);
            const c = vec3Control(title, read(key), (v) => {
                s.setTransform(e.uuid, key, key === 'rotation' ? (v.map((d) => d / DEG) as Vec3) : v);
            }, key === 'rotation' ? 5 : 0.1);
            this.controls.push({ sync: () => c.sync(read(key)) });
            return c.node;
        });
        return <Section title="Transform">{rows}</Section>;
    }

    private components(e: ThreeEntity): Node[] {
        const s = this.session;
        const assets: AssetChoices = {
            list: (accept) => s.assets().filter((p) => !accept || accept.some((ext) => p.toLowerCase().endsWith(ext))),
            import: async (accept) => (this.onImportAsset ? this.onImportAsset(accept) : null),
        };
        const entities = () => [...s.world].filter((x) => x.uuid !== e.uuid).map((x) => ({ value: x.uuid, label: x.name || x.uuid.slice(0, 8) }));
        return Object.keys(e.userData.components).map((name) => {
            const type: ComponentType | undefined = s.runtime.typeOf(name);
            const kind = s.runtime.kind(name);
            const remove = (
                <button type="button" className="editor-icon-button" title={`Remove ${name}`} onClick={() => s.removeComponent(e.uuid, name)}>
                    <Icon name="trash" />
                </button>
            );
            const isScript = s.scripts().includes(name);
            const edit = isScript
                ? (
                    <button type="button" className="editor-icon-button" title={`Edit the ${name} script`} onClick={() => this.onEditScript?.(name)}>
                        <Icon name="code" />
                    </button>
                )
                : "";
            if (!type) {
                return (
                    <Section title={name}>
                        <p className="editor-note">{isScript
                            ? "This component's script doesn't compile, so its fields can't be edited. Fix it in the script editor; until then the component is kept and saved as it is."
                            : "There's no component of this name in the project, so it can't be edited. It's kept and saved as it is."}</p>
                        <div className="editor-component-head">{edit}{remove}</div>
                    </Section>
                );
            }
            const fields: Node[] = [];
            const rows: { key: string; def: FieldDef; control: FieldControl; row: HTMLElement }[] = [];
            for (const [key, def] of Object.entries(type.schema.fields)) {
                if (def.hidden) continue;
                const live = () => s.entity(e.uuid)?.userData.components[name] as Record<string, unknown> | undefined;
                const set = (json: unknown) => s.setField(e.uuid, name, key, json);
                const control = name === 'Model' && (key === 'animation' || key === 'part')
                    // a model's clips and meshes are only known once it has loaded
                    ? choiceControl(key, live()?.[key], set, () => {
                        const c = live();
                        const names = c ? (key === 'part' ? modelParts(c) : modelAnimations(c)) : [];
                        return [{ value: '', label: key === 'part' ? '(whole model)' : '(none)' }, ...names.map((n) => ({ value: n, label: n }))];
                    }, def)
                    : fieldControl(key, def, fieldToJson(def, live()?.[key]), set, entities, assets);
                const row = <div className="editor-field">{control.node}</div> as HTMLElement;
                rows.push({ key, def, control, row });
                fields.push(row);
                this.controls.push({
                    sync: () => {
                        const c = live();
                        if (!c) return;
                        control.sync(fieldToJson(def, c[key]));
                        if (def.showIf) row.hidden = !def.showIf(c);
                    },
                });
            }
            // the runtime's own field: whether update/fixedUpdate run while editing (only worth
            // showing for kinds that have them)
            let animate: Node | string = "";
            const animateDef = type.schema.fields.animate;
            if (animateDef && (kind?.update || kind?.fixedUpdate)) {
                const def = { ...animateDef, hidden: false };
                const live = () => s.entity(e.uuid)?.userData.components[name] as Record<string, unknown> | undefined;
                const control = fieldControl('animate', def, live()?.animate !== false, (json) => s.setField(e.uuid, name, 'animate', json), entities);
                animate = <div className="editor-animate" title="Run this component's updates while editing. In play mode it always runs.">{control.node}</div>;
                this.controls.push({ sync: () => { const c = live(); if (c) control.sync(c.animate !== false); } });
            }
            const section = (
                <Section title={name}>
                    <div className="editor-component-head">
                        {kind?.description ? <span className="editor-note">{kind.description}</span> : ""}
                        {edit}
                        {remove}
                    </div>
                    {animate}
                    {fields.length ? fields : <p className="editor-note">No fields.</p>}
                </Section>
            );
            return section;
        });
    }

    private addMenu(e: ThreeEntity): Node {
        const s = this.session;
        const items = (): MenuEntry[] => {
            const have = new Set(Object.keys(s.entity(e.uuid)?.userData.components ?? {}));
            const kinds = s.runtime.allKinds().filter((k) => !have.has(k.type.schema.name));
            const group = (origin: 'builtin' | 'script'): MenuEntry[] =>
                kinds.filter((k) => k.origin === origin).map((k) => ({
                    label: k.type.schema.name,
                    title: k.description,
                    onSelect: () => s.addComponent(e.uuid, k.type.schema.name),
                }));
            const builtins = group('builtin');
            const scripts = group('script');
            const out: MenuEntry[] = [...builtins];
            if (builtins.length && scripts.length) out.push('separator');
            out.push(...scripts);
            if (!out.length) out.push({ note: 'Every component is already added' });
            if (this.onNewScript) out.push('separator', { label: 'New component…', title: 'Write a new script component, and add it here', onSelect: () => this.onNewScript?.(e.uuid) });
            return out;
        };
        return <div className="editor-add-component"><Menu label="Add component" items={items} /></div>;
    }
}
