import type { BufferGeometry, Mesh } from 'three';
import { History } from '../editor/history';
import { Signal } from '../signal';
import type { ScreenRect } from './edit-view';
import { PointTransform, type Axis, type TransformInput, type TransformKind } from './transform';
import { EditMesh, type MeshSelection, type SelectMode } from './mesh';
import type { ModelViewport } from './viewport';

/** writes moved vertices' positions into the mesh's geometry, where each of them is */
function writePositions(mesh: Mesh, edit: EditMesh, verts: number[]): void {
    const position = mesh.geometry.getAttribute('position');
    for (const v of verts) {
        const [x, y, z] = edit.position(v);
        for (const i of edit.source.vertices[v] ?? []) position.setXYZ(i, x, y, z);
    }
    position.needsUpdate = true;
    mesh.geometry.computeBoundingSphere();
    mesh.geometry.computeBoundingBox();
}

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
    /** what a running tool (G, R, S) is doing, for the status line; '' when none is */
    readonly status = new Signal('');
    /** bumped when a mesh's geometry is written (its counts may have changed) */
    readonly written = new Signal(0);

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

    /* ── changing the mesh ─────────────────────────────────────── */

    /**
     * Changes the edit mesh, in one undo step: `fn` edits it and returns whether it changed
     * anything. The mesh's geometry is written, so the view and exports have the change.
     */
    modify(label: string, fn: (edit: EditMesh) => boolean): boolean {
        const mesh = this.mesh.get();
        const edit = this.edit;
        if (!mesh || !edit) return false;
        const before = edit.clone();
        if (!fn(edit)) {
            edit.copyFrom(before);
            return false;
        }
        this.record(label, mesh, edit, before, edit.clone());
        return true;
    }

    /**
     * Starts moving, rotating or scaling the selected vertices (G, R, S), following the pointer
     * until a click or Enter applies it (one undo step) or Escape or a right click cancels it.
     * Returns why it can't start, or null.
     */
    transform(kind: TransformKind): string | null {
        const mesh = this.mesh.get();
        const edit = this.edit;
        if (!mesh || !edit) return 'Edit a mesh first (Tab)';
        const verts = [...edit.selectedVerts];
        if (!verts.length) return 'Select something to transform';
        const v = this.viewport;
        mesh.updateWorldMatrix(true, false);
        const before = edit.clone();
        const tool = new PointTransform(kind, verts.map((i) => edit.position(i)), mesh.matrixWorld, v.view.camera, v.size.width, v.size.height, v.pointerAt);
        const input: TransformInput = { axis: null, plane: false, typed: '', snap: false };
        let at = v.pointerAt;
        const update = () => {
            const points = tool.apply(at, input);
            verts.forEach((i, k) => { for (let c = 0; c < 3; c++) edit.positions[i * 3 + c] = points[k][c]; });
            writePositions(mesh, edit, verts);
            v.updateEditPositions(verts);
            this.status.set(tool.describe(input));
        };
        v.beginModal({
            move: (x, y, e) => { at = { x, y }; input.snap = e.ctrlKey || e.metaKey; update(); },
            key: (e) => {
                const k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
                if (k === 'x' || k === 'y' || k === 'z') {
                    const axis = k as Axis;
                    const same = input.axis === axis && input.plane === e.shiftKey;
                    input.axis = same ? null : axis;
                    input.plane = !same && e.shiftKey;
                } else if (/^[0-9.]$/.test(e.key)) input.typed += e.key;
                else if (e.key === '-') input.typed = input.typed.startsWith('-') ? input.typed.slice(1) : `-${input.typed}`;
                else if (e.key === 'Backspace') input.typed = input.typed.slice(0, -1);
                else if (e.key === 'Control' || e.key === 'Meta') input.snap = true;
                else return;
                update();
            },
            confirm: () => {
                this.status.set('');
                edit.recomputeNormals(verts);
                const after = edit.clone();
                if (verts.every((i) => [0, 1, 2].every((c) => after.positions[i * 3 + c] === before.positions[i * 3 + c]))) {
                    edit.copyFrom(before);
                    return;
                }
                this.record(kind === 'move' ? 'Move' : kind === 'rotate' ? 'Rotate' : 'Scale', mesh, edit, before, after);
            },
            cancel: () => {
                this.status.set('');
                edit.copyFrom(before);
                writePositions(mesh, edit, verts);
                v.updateEditPositions(verts);
            },
        });
        update();
        return null;
    }

    /** an undo step for a change of the mesh: from one copy of it to another */
    private record(label: string, mesh: Mesh, edit: EditMesh, before: EditMesh, after: EditMesh): void {
        this.history.push({
            label,
            apply: () => { edit.copyFrom(after); this.write(mesh, edit); },
            revert: () => { edit.copyFrom(before); this.write(mesh, edit); },
        });
    }

    /** writes the edit mesh into the mesh's geometry, and shows it again */
    private write(mesh: Mesh, edit: EditMesh): void {
        const geometry = edit.toGeometry();
        mesh.geometry.dispose();
        mesh.geometry.copy(geometry);
        geometry.dispose();
        if (this.mesh.get() === mesh) this.viewport.setEdit(mesh, edit);
        this.selectMode.set(edit.mode);
        this.written.set(this.written.get() + 1);
        this.changed.set(this.changed.get() + 1);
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
