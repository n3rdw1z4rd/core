import type { BufferGeometry, Mesh } from 'three';
import { History } from '../editor/history';
import { Signal } from '../signal';
import type { ScreenRect } from './edit-view';
import { EditMesh, type MeshSelection, type SelectMode } from './mesh';
import type { ModelViewport } from './viewport';

const sameSelection = (a: MeshSelection, b: MeshSelection) =>
    a.mode === b.mode && [a.verts, a.edges, a.faces].every((list, i) => {
        const other = [b.verts, b.edges, b.faces][i];
        return list.length === other.length && list.every((x, j) => x === other[j]);
    });

/**
 * Edit mode: a mesh's vertices, edges and faces, selected in the view, as Blender's edit mode.
 * Entering and leaving it, the select mode and every change of selection are in the undo history.
 *
 * A mesh's {@link EditMesh} is kept (for its geometry) while the modeler runs, so its selection is
 * still there when edit mode starts on it again, and is shared by the meshes that share the
 * geometry, as linked duplicates in Blender share their mesh.
 *
 * @category Modeler
 */
export class EditMode {
    /** the mesh being edited, or null (object mode) */
    readonly mesh = new Signal<Mesh | null>(null);
    /** the select mode: what a click or a box picks */
    readonly selectMode = new Signal<SelectMode>('vertex');
    /** bumped when the selection changes */
    readonly changed = new Signal(0);
    readonly history = new History();
    /** called when undo or redo enters edit mode on a mesh, which is then the object selected */
    onEnter: ((mesh: Mesh) => void) | null = null;

    private readonly cache = new WeakMap<BufferGeometry, EditMesh>();

    constructor(private readonly viewport: ModelViewport) {}

    /** The edit mesh of a mesh: read from its geometry the first time. */
    editMeshOf(mesh: Mesh): EditMesh {
        let edit = this.cache.get(mesh.geometry);
        if (!edit) {
            edit = EditMesh.fromGeometry(mesh.geometry);
            edit.mode = this.selectMode.get();
            this.cache.set(mesh.geometry, edit);
        }
        return edit;
    }

    /** The edit mesh being edited, if any. */
    get edit(): EditMesh | null {
        const mesh = this.mesh.get();
        return mesh ? this.editMeshOf(mesh) : null;
    }

    /** Starts editing a mesh, or stops (null). */
    toggle(mesh: Mesh | null): void {
        const from = this.mesh.get();
        if (from === mesh) return;
        this.history.push({
            label: mesh ? 'Edit mode' : 'Object mode',
            apply: () => this.set(mesh),
            revert: () => this.set(from),
        });
    }

    /** Switches between selecting vertices, edges and faces. */
    setSelectMode(mode: SelectMode): void {
        const edit = this.edit;
        if (!edit) {
            this.selectMode.set(mode);
            return;
        }
        if (edit.mode === mode) return;
        this.change(`Select ${mode === 'vertex' ? 'vertices' : `${mode}s`}`, (e) => e.setMode(mode));
    }

    /** Changes the selection of the edit mesh, in one undo step (none if nothing changed). */
    change(label: string, fn: (edit: EditMesh) => void): void {
        const edit = this.edit;
        if (!edit) return;
        const before = edit.selection();
        fn(edit);
        const after = edit.selection();
        edit.setSelection(before);
        if (sameSelection(before, after)) return;
        this.history.push({
            label,
            apply: () => this.restore(edit, after),
            revert: () => this.restore(edit, before),
        });
    }

    /** A click on an element (null: on nothing): selects only it, or with `add` adds it or takes it away. */
    click(element: number | null, add: boolean): void {
        if (element === null) {
            if (!add) this.change('Select none', (e) => e.clearSelection());
            return;
        }
        this.change('Select', (e) => {
            if (!add) e.selectOnly([element]);
            else e.select([element], !e.isSelected(element));
        });
    }

    /** A box dragged in the view: its elements become the selection, or are added or taken away. */
    box(rect: ScreenRect, how: 'set' | 'add' | 'subtract'): void {
        const inside = this.viewport.elementsIn(rect);
        this.change('Box select', (e) => {
            if (how === 'set') e.selectOnly(inside);
            else e.select(inside, how === 'add');
        });
    }

    undo(): void {
        this.history.undo();
    }

    redo(): void {
        this.history.redo();
    }

    private restore(edit: EditMesh, s: MeshSelection): void {
        edit.setSelection(s);
        this.selectMode.set(s.mode);
        if (this.edit === edit) this.viewport.refreshEdit();
        this.changed.set(this.changed.get() + 1);
    }

    private set(mesh: Mesh | null): void {
        this.mesh.set(mesh);
        if (mesh) {
            const edit = this.editMeshOf(mesh);
            this.selectMode.set(edit.mode);
            this.viewport.setEdit(mesh, edit);
            this.onEnter?.(mesh);
        } else {
            this.viewport.setEdit(null);
        }
        this.changed.set(this.changed.get() + 1);
    }

    /** Leaves edit mode, without undo (the model is closing), and forgets the history. */
    reset(): void {
        this.mesh.set(null);
        this.viewport.setEdit(null);
        this.history.clear();
        this.changed.set(this.changed.get() + 1);
    }
}
