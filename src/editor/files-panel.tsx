import { assetKind } from '../engine/assets';
import { Signal } from '../signal';
import { alertBox, ask, promptBox } from '../smoke-ui/components/Sheet';
import { Tree, type TreeNode } from '../smoke-ui/components/Tree';
import { sceneName, type EditorSession } from './session';

/** The drag-and-drop type of a project file dragged from the file tree: its path. @category Editor */
export const FILE_DRAG_TYPE = 'application/x-n3rdw1z4rd-file';

/** What a file in the project is, by its path. @category Editor */
export type FileKind = 'scene' | 'component' | 'prefab' | 'model' | 'texture' | 'audio' | 'material' | 'file';

/** What a project file is, from its path. @category Editor */
export function fileKind(path: string): FileKind {
    if (path.endsWith('.scene.json')) return 'scene';
    if (path.startsWith('components/') && path.endsWith('.js')) return 'component';
    if (path.endsWith('.prefab.json')) return 'prefab';
    if (path.endsWith('.material.json')) return 'material';
    return assetKind(path) ?? 'file';
}

/** What the file tree asks the editor to do. */
export interface FilesActions {
    editScript(name: string): void;
    /** called before and after a component is renamed, so an open editor can follow it */
    renamingScript?(from: string): Promise<void>;
    renamedScript?(from: string, to: string): void;
    newComponent(): void;
    placePrefab(name: string): void;
    addModel(path: string): void;
    importAssets(): void;
    replaceAsset(path: string): void;
    say(text: string): void;
    /** runs an action, showing what goes wrong */
    guard(fn: () => unknown): () => void;
}

interface MenuItem {
    label: string;
    onSelect: () => void;
    disabled?: boolean;
    danger?: boolean;
    title?: string;
}

const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const componentName = (path: string) => fileName(path).replace(/\.js$/, '');
const prefabName = (path: string) => fileName(path).replace(/\.prefab\.json$/, '');

/**
 * The project's files, as a tree of their folders: scenes, script components, prefabs and
 * assets. Double-click opens a scene, edits a component, or places a prefab or model; F2 renames;
 * right-click has the rest. Files drag into the view (prefabs and models are placed where they
 * drop) and onto the inspector's asset fields.
 *
 * @category Editor
 */
export class FilesPanel {
    readonly node: HTMLElement;
    readonly selected = new Signal<string | null>(null);
    private readonly nodes = new Signal<TreeNode[]>([]);
    private menu: HTMLElement | null = null;
    private queued = false;
    private readonly offs: (() => void)[];

    constructor(private readonly session: EditorSession, private readonly actions: FilesActions) {
        const tree = (
            <Tree label="Files" nodes={this.nodes} selected={this.selected} filter={true}
                onActivate={(id) => this.activate(id)}
                onRename={(id, name) => actions.guard(() => this.rename(id, name))()}
                // rows drag (into the view, onto fields); files don't move between folders yet
                onMove={() => actions.say('Files stay in their folders: drag one into the view, or onto a field in the inspector')} />
        ) as HTMLElement;
        this.node = <nav className="editor-files" aria-label="Files">{tree}</nav> as HTMLElement;
        // what a drag carries: the file's path (folders don't drag anywhere useful)
        this.node.addEventListener('dragstart', (e) => {
            const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
            if (!id || id.startsWith('dir:') || !e.dataTransfer) return;
            e.dataTransfer.setData(FILE_DRAG_TYPE, id);
            e.dataTransfer.effectAllowed = 'copy';
        });
        this.node.addEventListener('contextmenu', (e) => {
            if (!session.project.get()) return;
            e.preventDefault();
            const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id ?? null;
            if (id && !id.startsWith('dir:')) this.selected.set(id);
            this.openMenu(e.clientX, e.clientY, this.menuFor(id));
        });
        this.node.addEventListener('keydown', (e) => {
            if (e.key !== 'Delete' && e.key !== 'Backspace') return;
            const id = this.selected.get();
            if (!id || id.startsWith('dir:') || (e.target as HTMLElement).closest('input')) return;
            e.preventDefault();
            e.stopPropagation();
            actions.guard(() => this.remove(id))();
        });
        const rebuild = () => this.rebuild();
        this.offs = [
            session.filesVersion.subscribe(rebuild),
            session.missingAssets.subscribe(rebuild),
            session.scriptErrors.subscribe(rebuild),
            session.dirty.subscribe(rebuild),
        ];
        this.rebuild();
    }

    /** Builds the tree again from the project's files (at most once a frame). */
    rebuild(): void {
        if (this.queued) return;
        this.queued = true;
        requestAnimationFrame(() => {
            this.queued = false;
            this.nodes.set(this.build());
        });
    }

    /** The tree, now (for tests and the first frame). */
    build(): TreeNode[] {
        const p = this.session.project.get();
        if (!p) return [];
        const missing = new Set(this.session.missingAssets.get().map((m) => m.path));
        const broken = new Set(this.session.scriptErrors.get().map((e) => e.component));
        const root: TreeNode[] = [];
        const dirs = new Map<string, TreeNode>();
        const dirOf = (folder: string): TreeNode[] => {
            if (!folder) return root;
            const existing = dirs.get(folder);
            if (existing) return existing.children!;
            const at = folder.lastIndexOf('/');
            const parent = dirOf(at < 0 ? '' : folder.slice(0, at));
            const node: TreeNode = { id: `dir:${folder}/`, label: folder.slice(at + 1), children: [] };
            parent.push(node);
            dirs.set(folder, node);
            return node.children!;
        };
        for (const path of this.session.filePaths()) {
            const kind = fileKind(path);
            // scenes, components and prefabs have folders of their own; an asset says what it is
            const info: string[] = kind === 'scene' || kind === 'component' || kind === 'prefab' ? [] : [kind];
            if (kind === 'scene') {
                if (path === p.scene) info.push('open');
                if (path === p.doc.startScene) info.push('start');
            }
            if (missing.has(path)) info.push('⚠ missing');
            if (kind === 'component' && broken.has(componentName(path))) info.push("⚠ doesn't compile");
            const at = path.lastIndexOf('/');
            dirOf(at < 0 ? '' : path.slice(0, at)).push({ id: path, label: kind === 'scene' ? sceneName(path) : fileName(path), info: info.join(' · ') });
        }
        // folders first, then files, each by name
        const sort = (list: TreeNode[]) => {
            list.sort((a, b) => Number(!a.children) - Number(!b.children) || a.label.localeCompare(b.label));
            for (const n of list) if (n.children) sort(n.children);
        };
        sort(root);
        return root;
    }

    /** Double-click: open a scene, edit a component, place a prefab or model. */
    activate(path: string): void {
        if (path.startsWith('dir:')) return;
        const { session, actions } = this;
        const playing = session.mode.get() === 'play';
        switch (fileKind(path)) {
            case 'scene':
                if (playing) return actions.say('Stop playing to open another scene');
                return actions.guard(async () => {
                    await session.openScene(path);
                    actions.say(`Opened ${sceneName(path)}`);
                })();
            case 'component':
                return actions.editScript(componentName(path));
            case 'prefab':
                if (playing) return actions.say('Stop playing to place a prefab');
                return actions.placePrefab(prefabName(path));
            case 'model':
                if (playing) return actions.say('Stop playing to add a model');
                return actions.addModel(path);
            default:
                return actions.say(`Drag ${fileName(path)} onto a field in the inspector to use it`);
        }
    }

    /** Renames a file (F2, or Rename… in its menu), following what it is. */
    async rename(path: string, typed: string): Promise<void> {
        const { session, actions } = this;
        const name = typed.trim();
        if (!name || path.startsWith('dir:') || name === fileName(path)) return;
        switch (fileKind(path)) {
            case 'scene': {
                const to = await session.renameScene(path, name.replace(/\.scene\.json$/, ''));
                actions.say(`Renamed the scene to ${sceneName(to)}`);
                break;
            }
            case 'component': {
                const from = componentName(path);
                const to = name.replace(/\.js$/, '');
                await actions.renamingScript?.(from);
                const { mentions } = await session.renameScript(from, to);
                actions.renamedScript?.(from, to);
                actions.say(`Renamed ${from} to ${to}`);
                if (mentions.length) await alertBox('Renamed', `${mentions.join(', ')} ${mentions.length > 1 ? 'name' : 'names'} ${from} in ${mentions.length > 1 ? 'their' : 'its'} code: change ${mentions.length > 1 ? 'them' : 'it'} to ${to} by hand.`);
                break;
            }
            case 'prefab': {
                const from = prefabName(path);
                const to = name.replace(/\.prefab\.json$/, '');
                const { mentions } = await session.renamePrefab(from, to);
                actions.say(`Renamed the prefab ${from} to ${to}`);
                if (mentions.length) await alertBox('Renamed', `${mentions.join(', ')} ${mentions.length > 1 ? 'name' : 'names'} ${from} in ${mentions.length > 1 ? 'their' : 'its'} code (to spawn it?): change ${mentions.length > 1 ? 'them' : 'it'} to ${to} by hand. Copies already placed don't change.`);
                break;
            }
            default: {
                const to = await session.renameAsset(path, name);
                actions.say(`Renamed ${fileName(path)} to ${fileName(to)}`);
            }
        }
    }

    /** Deletes a file, asking first, and saying where it's used. */
    async remove(path: string): Promise<void> {
        const { session, actions } = this;
        const p = session.project.get();
        if (!p) return;
        const kind = fileKind(path);
        const name = fileName(path);
        if (kind === 'scene') {
            if (path === p.scene) return void (await alertBox(`Can't delete ${sceneName(path)}`, "It's the scene open: open another scene first."));
            if (p.doc.scenes.length < 2) return void (await alertBox(`Can't delete ${sceneName(path)}`, "It's the project's only scene."));
        }
        const uses = await session.usesOf(path);
        const what = {
            scene: uses.length ? 'The game will start in the first scene left.' : '',
            component: 'Components of it on entities stay, as saved, but won\'t run.',
            prefab: 'Copies already placed stay.',
        }[kind as 'scene' | 'component' | 'prefab'] ?? 'Components that use it will show nothing.';
        const used = uses.length ? `Used by: ${uses.slice(0, 6).join(', ')}${uses.length > 6 ? `, and ${uses.length - 6} more` : ''}. ` : '';
        const answer = await ask(`Delete ${name}?`, `${used}${what} Save deletes its file.`, [
            { label: 'Cancel', value: 'cancel' },
            { label: 'Delete', value: 'delete', danger: true },
        ]);
        if (answer !== 'delete') return;
        if (kind === 'scene') session.deleteScene(path);
        else if (kind === 'component') session.deleteScript(componentName(path));
        else if (kind === 'prefab') session.deletePrefab(prefabName(path));
        else session.deleteAsset(path);
        if (this.selected.get() === path) this.selected.set(null);
        actions.say(`Deleted ${name} from the project`);
    }

    /** Asks for a file's new name, then renames it. */
    private async askRename(path: string): Promise<void> {
        const kind = fileKind(path);
        const value = kind === 'scene' ? sceneName(path) : kind === 'component' ? componentName(path) : kind === 'prefab' ? prefabName(path) : fileName(path);
        const r = await promptBox(`Rename ${fileName(path)}`, {
            message: {
                scene: 'Its file is renamed; the start scene follows.',
                component: 'Every entity with it, in every scene and prefab, follows. It\'s what scenes save it under: letters, digits and _.',
                prefab: 'Copies already placed don\'t change.',
            }[kind as 'scene' | 'component' | 'prefab'] ?? 'Everything that uses it (scenes, prefabs, materials) follows. Keep its extension.',
            fields: [{ name: 'name', label: 'Name', value, required: true }],
            ok: 'Rename',
        });
        if (!r) return;
        await this.rename(path, String(r.name));
    }

    private menuFor(id: string | null): (MenuItem | 'separator')[] {
        const { session, actions } = this;
        const p = session.project.get()!;
        const playing = session.mode.get() === 'play';
        const g = actions.guard;
        const make: MenuItem[] = [
            { label: 'New scene…', onSelect: g(() => this.askNewScene()), disabled: playing },
            { label: 'New component…', onSelect: g(() => actions.newComponent()) },
            { label: 'Import assets…', onSelect: g(() => actions.importAssets()) },
        ];
        if (!id || id.startsWith('dir:')) return make;
        const kind = fileKind(id);
        const own: MenuItem[] = [];
        if (kind === 'scene') {
            own.push({ label: 'Open', onSelect: () => this.activate(id), disabled: playing || id === p.scene });
            own.push({ label: 'Start the game here', onSelect: g(() => { session.setStartScene(id); actions.say(`The game starts in ${sceneName(id)}`); }), disabled: id === p.doc.startScene });
        } else if (kind === 'component') {
            own.push({ label: 'Edit', onSelect: () => this.activate(id) });
        } else if (kind === 'prefab') {
            own.push({ label: 'Place in scene', onSelect: () => this.activate(id), disabled: playing });
        } else {
            if (kind === 'model') own.push({ label: 'Add to scene', onSelect: () => this.activate(id), disabled: playing });
            own.push({ label: 'Replace…', onSelect: g(() => actions.replaceAsset(id)) });
        }
        own.push(
            { label: 'Rename…', onSelect: g(() => this.askRename(id)), disabled: playing && kind !== 'prefab' && kind !== 'scene' },
            { label: 'Delete…', onSelect: g(() => this.remove(id)), danger: true },
        );
        return [...own, 'separator', ...make];
    }

    private async askNewScene(): Promise<void> {
        let value = 'New scene';
        for (;;) {
            const r = await promptBox('New scene', {
                message: 'A camera and lights, to start from. The scene you leave keeps its unsaved changes.',
                fields: [{ name: 'name', label: 'Name', value, required: true }],
                ok: 'Create',
            });
            if (!r) return;
            value = String(r.name).trim();
            const bad = this.session.checkSceneName(value);
            if (!bad) break;
            await alertBox("Can't use that name", bad);
        }
        await this.session.newScene(value);
        this.actions.say(`Made the scene ${value}: it's saved with the project`);
    }

    /** A menu at the pointer; closes on a pick, a click elsewhere or Escape. */
    private openMenu(x: number, y: number, items: (MenuItem | 'separator')[]): void {
        this.closeMenu();
        const menu = <div className="editor-context-menu smoke-menu-list" role="menu" /> as HTMLElement;
        for (const item of items) {
            if (item === 'separator') {
                menu.append(<div className="smoke-menu-separator" role="separator" />);
                continue;
            }
            const button = (
                <button type="button" role="menuitem" className={`smoke-menu-item${item.danger ? ' editor-danger' : ''}`} disabled={!!item.disabled} title={item.title ?? ''}>{item.label}</button>
            ) as HTMLButtonElement;
            button.addEventListener('click', () => {
                this.closeMenu();
                item.onSelect();
            });
            menu.append(button);
        }
        menu.addEventListener('keydown', (e) => {
            const buttons = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
            const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
            if (e.key === 'Escape') this.closeMenu();
            else if (e.key === 'ArrowDown') buttons[(at + 1) % buttons.length]?.focus();
            else if (e.key === 'ArrowUp') buttons[(at - 1 + buttons.length) % buttons.length]?.focus();
            else return;
            e.preventDefault();
            e.stopPropagation();
        });
        document.body.append(menu);
        // inside the window
        const r = menu.getBoundingClientRect();
        menu.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
        menu.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
        menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
        this.menu = menu;
        setTimeout(() => document.addEventListener('pointerdown', this.outside, true));
    }

    private readonly outside = (e: PointerEvent) => {
        if (this.menu && !this.menu.contains(e.target as Node)) this.closeMenu();
    };

    private closeMenu(): void {
        document.removeEventListener('pointerdown', this.outside, true);
        this.menu?.remove();
        this.menu = null;
    }

    dispose(): void {
        this.closeMenu();
        for (const off of this.offs) off();
    }
}
