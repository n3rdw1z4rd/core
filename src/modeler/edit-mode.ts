import { Matrix4, Quaternion, Vector3, type BufferGeometry, type Mesh, type Object3D } from 'three';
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

const isAncestor = (a: Object3D, o: Object3D) => { for (let p = o.parent; p; p = p.parent) if (p === a) return true; return false; };

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

const sameSelection = (a: MeshSelection, b: MeshSelection) =>
    a.mode === b.mode && [a.verts, a.edges, a.faces, a.uv ?? []].every((list, i) => {
        const other = [b.verts, b.edges, b.faces, b.uv ?? []][i];
        return list.length === other.length && list.every((x, j) => x === other[j]);
    });

/** Edit mode as one model left it: see {@link EditMode.suspend}. @category Modeler */
export interface EditModeState {
    mesh: Mesh | null;
    selectMode: SelectMode;
    history: History;
}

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
    private hist = new History();
    /** the undo history (one per model: see {@link EditMode.suspend}) */
    get history(): History { return this.hist; }
    /** bumped when the undo history changes, or another model's takes its place */
    readonly historyChanged = new Signal(0);
    private offHistory = this.watch(this.hist);
    private watch(history: History): () => void {
        this.offHistory?.();
        const bump = () => this.historyChanged.set(this.historyChanged.get() + 1);
        const off = history.version.subscribe(bump);
        bump();
        return off;
    }
    /** called when undo or redo enters edit mode on a mesh, which is then the object selected */
    onEnter: ((mesh: Mesh) => void) | null = null;
    /** what a running tool (G, R, S) is doing, for the status line; '' when none is */
    readonly status = new Signal('');
    /** bumped when a mesh's geometry is written (its counts may have changed) */
    readonly written = new Signal(0);
    /**
     * The axes (0 X, 1 Y, 2 Z) a mesh's mirror modifier clips on, if any: a vertex on the mirror
     * plane stays on it as it moves, and none crosses it.
     */
    clipAxes: ((mesh: Mesh) => (0 | 1 | 2)[]) | null = null;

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

    /**
     * Gives a mesh the edit mesh it was made from (a shape added, a copy of a mesh): reading its
     * geometry would give triangles, and this keeps its quads and n-gons.
     */
    adopt(mesh: Mesh, edit: EditMesh): void {
        edit.mode = this.selectMode.get();
        this.cache.set(mesh.geometry, edit);
    }

    /** The edit mesh a mesh has already, if it was read or adopted (none is made). */
    knownEditMesh(mesh: Mesh): EditMesh | undefined {
        return this.cache.get(mesh.geometry);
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
     * Changes whole meshes, not in edit mode (Shade Smooth in object mode): `fn` edits each one's
     * edit mesh and returns whether it changed. Meshes sharing a geometry are changed once. One
     * undo step for them all, with `also` (done after the meshes change, undone before they go
     * back). Returns how many changed.
     */
    modifyMeshes(meshes: Mesh[], label: string, fn: (edit: EditMesh) => boolean, also?: { apply(): void; revert(): void }): number {
        const steps: { mesh: Mesh; edit: EditMesh; before: EditMesh; after: EditMesh }[] = [];
        const done = new Set<BufferGeometry>();
        for (const mesh of meshes) {
            if (done.has(mesh.geometry)) continue;
            done.add(mesh.geometry);
            const edit = this.editMeshOf(mesh);
            const before = edit.clone();
            if (!fn(edit)) {
                edit.copyFrom(before);
                continue;
            }
            steps.push({ mesh, edit, before, after: edit.clone() });
        }
        if (!steps.length) return 0;
        this.history.push({
            label,
            apply: () => { for (const s of steps) { s.edit.copyFrom(s.after); this.write(s.mesh, s.edit); } also?.apply(); },
            revert: () => { also?.revert(); for (const s of steps) { s.edit.copyFrom(s.before); this.write(s.mesh, s.edit); } },
        });
        return steps.length;
    }

    /**
     * Starts moving, rotating or scaling the selected vertices (G, R, S), following the pointer
     * until a click or Enter applies it (one undo step) or Escape or a right click cancels it.
     * Returns why it can't start, or null.
     *
     * With `options`, it finishes another tool (extrude): `before` is the mesh before that tool,
     * so the undo step and cancelling cover both, `label` names the step, `normal` (world) is the
     * axis "N" constrains to, and starts constrained to.
     */
    transform(kind: TransformKind, options: { before?: EditMesh; label?: string; normal?: Vector3; free?: boolean } = {}): string | null {
        const mesh = this.mesh.get();
        const edit = this.edit;
        if (!mesh || !edit) return 'Edit a mesh first (Tab)';
        const verts = [...edit.selectedVerts];
        if (!verts.length) return 'Select something to transform';
        const v = this.viewport;
        mesh.updateWorldMatrix(true, false);
        const before = options.before ?? edit.clone();
        const moved = edit.clone();
        const tool = new PointTransform(kind, verts.map((i) => edit.position(i)), mesh.matrixWorld, v.view.camera, v.size.width, v.size.height, v.pointerAt, options.normal);
        const input: TransformInput = { axis: options.normal && !options.free ? 'normal' : null, plane: false, typed: '', snap: false };
        const label = options.label ?? (kind === 'move' ? 'Move' : kind === 'rotate' ? 'Rotate' : 'Scale');
        const clip = this.clipAxes?.(mesh) ?? [];
        this.runModal(input, {
            update: (at) => {
                const points = tool.apply(at, input);
                for (const c of clip) {
                    points.forEach((p, k) => {
                        const from = tool.original[k][c];
                        if (Math.abs(from) <= 1e-6 || Math.sign(p[c]) !== Math.sign(from)) p[c] = 0;
                    });
                }
                verts.forEach((i, k) => { for (let c = 0; c < 3; c++) edit.positions[i * 3 + c] = points[k][c]; });
                writePositions(mesh, edit, verts);
                v.updateEditPositions(verts);
                return (options.label ? `${options.label}: ` : '') + tool.describe(input);
            },
            confirm: () => {
                edit.recomputeNormals(verts);
                const after = edit.clone();
                const still = verts.every((i) => [0, 1, 2].every((c) => after.positions[i * 3 + c] === moved.positions[i * 3 + c]));
                if (still && !options.before) {
                    edit.copyFrom(before);
                    return;
                }
                this.record(label, mesh, edit, before, after);
            },
            cancel: () => {
                edit.copyFrom(before);
                if (options.before) this.write(mesh, edit);
                else {
                    writePositions(mesh, edit, verts);
                    v.updateEditPositions(verts);
                }
            },
        });
        return null;
    }

    /**
     * Moves, rotates or scales objects (G, R, S in object mode), about the middle of their
     * origins, as {@link transform} does vertices: following the pointer until a click or Enter
     * applies it (one undo step), or Escape or a right click cancels it.
     *
     * With `options.before`, it finishes another step (Shift+D's duplicate): `before` undoes
     * that and `after` does it again (it must do nothing more when done already), so the undo step covers both, and cancelling undoes it too.
     * `label` names the step; `done` is told how it ended. Returns why it can't start, or null.
     */
    transformObjects(kind: TransformKind, objects: Object3D[], options: { label?: string; before?: () => void; after?: () => void; done?: (applied: boolean) => void } = {}): string | null {
        // an object inside another moving one moves with it
        const list = objects.filter((o) => !objects.some((p) => p !== o && isAncestor(p, o)));
        if (!list.length) return 'Select an object to transform';
        const v = this.viewport;
        for (const o of list) o.updateWorldMatrix(true, false);
        const start = list.map((o) => ({ o, position: o.position.clone(), quaternion: o.quaternion.clone(), scale: o.scale.clone(), world: o.matrixWorld.clone() }));
        const tool = new PointTransform(kind, start.map((s) => new Vector3().setFromMatrixPosition(s.world).toArray()), new Matrix4(), v.view.camera, v.size.width, v.size.height, v.pointerAt);
        const input: TransformInput = { axis: null, plane: false, typed: '', snap: false };
        const label = options.label ?? (kind === 'move' ? 'Move' : kind === 'rotate' ? 'Rotate' : 'Scale');
        const put = (s: (typeof start)[number], world: Matrix4) => {
            const parent = s.o.parent;
            const local = parent ? new Matrix4().copy(parent.matrixWorld).invert().multiply(world) : world;
            local.decompose(s.o.position, s.o.quaternion, s.o.scale);
            s.o.updateMatrixWorld(true);
        };
        const back = () => { for (const s of start) { s.o.position.copy(s.position); s.o.quaternion.copy(s.quaternion); s.o.scale.copy(s.scale); s.o.updateMatrixWorld(true); } };
        this.runModal(input, {
            update: (at) => {
                const map = tool.worldMap(at, input);
                for (const s of start) put(s, new Matrix4().multiplyMatrices(map, s.world));
                return (options.label ? `${options.label}: ` : '') + tool.describe(input);
            },
            confirm: () => {
                const after = start.map((s) => ({ o: s.o, position: s.o.position.clone(), quaternion: s.o.quaternion.clone(), scale: s.o.scale.clone() }));
                const still = start.every((s, i) => s.position.equals(after[i].position) && s.quaternion.equals(after[i].quaternion) && s.scale.equals(after[i].scale));
                if (still && !options.before) return options.done?.(false);
                const set = (to: { o: Object3D; position: Vector3; quaternion: Quaternion; scale: Vector3 }[]) => {
                    for (const t of to) { t.o.position.copy(t.position); t.o.quaternion.copy(t.quaternion); t.o.scale.copy(t.scale); t.o.updateMatrixWorld(true); }
                };
                this.history.push({
                    label,
                    apply: () => { options.after?.(); set(after); this.changed.set(this.changed.get() + 1); },
                    revert: () => { back(); options.before?.(); this.changed.set(this.changed.get() + 1); },
                });
                options.done?.(true);
            },
            cancel: () => {
                back();
                options.before?.();
                options.done?.(false);
            },
        });
        return null;
    }

    /**
     * G, R, S on points that aren't a mesh's (an armature's joints, in edit mode): `move` is
     * given their new world positions as the pointer moves; `done` says whether it was applied
     * (the undo step is the caller's). Returns why it can't, or null.
     */
    transformPoints(kind: TransformKind, points: Vector3[], tool: { label: string; move(points: Vector3[]): void; done(applied: boolean): void }): string | null {
        if (!points.length) return 'Select something to transform';
        const v = this.viewport;
        const t = new PointTransform(kind, points.map((p) => p.toArray()), new Matrix4(), v.view.camera, v.size.width, v.size.height, v.pointerAt);
        const input: TransformInput = { axis: null, plane: false, typed: '', snap: false };
        this.runModal(input, {
            update: (at) => {
                tool.move(t.apply(at, input).map((p) => new Vector3(...p)));
                return `${tool.label}: ${t.describe(input)}`;
            },
            confirm: () => tool.done(true),
            cancel: () => { tool.move(points); tool.done(false); },
        });
        return null;
    }

    /**
     * Adds an edit mesh's faces to the mesh being edited (Add in edit mode), placed by `matrix`
     * (into the mesh's space), and selects them alone. One undo step. Returns why it can't, or null.
     */
    addInto(part: EditMesh, matrix: Matrix4, label: string): string | null {
        const edit = this.edit;
        if (!edit) return 'Edit a mesh first (Tab)';
        if (edit.vertexLayout.length) return 'This mesh has skin weights or shape keys: add the shape as an object of its own (Tab, then Shift+A)';
        this.modify(label, (e) => {
            e.append(part, matrix);
            return true;
        });
        return null;
    }

    /**
     * Extrudes (E): the selected faces as a region, moving along its normal, or else the
     * selected edges, moving freely. One undo step with the move; cancelling takes it all back.
     * Returns why it can't, or null.
     */
    extrude(): string | null {
        const mesh = this.mesh.get();
        const edit = this.edit;
        if (!mesh || !edit) return 'Edit a mesh first (Tab)';
        const before = edit.clone();
        const faces = edit.extrudeFaces();
        const edges = faces ? null : edit.extrudeEdges();
        if (!faces && !edges) return 'Select faces or edges to extrude';
        this.write(mesh, edit);
        mesh.updateWorldMatrix(true, false);
        const normal = faces ? new Vector3(...faces.normal).transformDirection(mesh.matrixWorld) : undefined;
        return this.transform('move', { before, label: 'Extrude', normal });
    }

    /**
     * Insets the selected faces (I): a rim inside their region's edge, as wide as the pointer
     * says (moving it towards the region's middle), or a typed width in metres; Ctrl for steps of
     * 1 cm. One undo step; cancelling takes it back. Returns why it can't, or null.
     */
    inset(): string | null {
        const mesh = this.mesh.get();
        const edit = this.edit;
        if (!mesh || !edit) return 'Edit a mesh first (Tab)';
        const before = edit.clone();
        const made = edit.insetFaces();
        if (!made) return edit.selectedFaces.size ? 'The selected faces have no edge to inset from: they close the mesh' : 'Select faces to inset';
        this.write(mesh, edit);
        const v = this.viewport;
        mesh.updateWorldMatrix(true, false);
        const { c, pxPerMetre, local } = this.measure(mesh, made.from);
        const start = v.pointerAt;
        const d0 = Math.hypot(start.x - c.x, start.y - c.y);
        const input: TransformInput = { axis: null, plane: false, typed: '', snap: false };
        let width = 0;
        this.runModal(input, {
            axes: false,
            update: (at) => {
                const typed = input.typed === '' || input.typed === '-' ? null : Number(input.typed);
                if (typed !== null) width = typed;
                else {
                    const d = Math.hypot(at.x - c.x, at.y - c.y);
                    width = Math.max(0, d0 - d) / pxPerMetre;
                    if (input.snap) width = Math.round(width * 100) / 100;
                }
                made.verts.forEach((i, k) => { for (let a = 0; a < 3; a++) edit.positions[i * 3 + a] = made.from[k][a] + made.dirs[k][a] * width * local; });
                writePositions(mesh, edit, made.verts);
                v.updateEditPositions(made.verts);
                return `Inset: ${+width.toFixed(4)} m  ·  move towards the middle, or type a width; click or Enter applies, Esc cancels`;
            },
            confirm: () => {
                edit.recomputeNormals(made.verts);
                this.record('Inset', mesh, edit, before, edit.clone());
            },
            cancel: () => {
                edit.copyFrom(before);
                this.write(mesh, edit);
            },
        });
        return null;
    }

    /**
     * Bevels the selected edges (Ctrl+B): a strip of face along each, as wide as the pointer
     * says (moving it away from their middle) up to where it would overlap, or a typed width in
     * metres; Ctrl for steps of 1 cm. One undo step; cancelling takes it back. Returns why it
     * can't, or null.
     */
    bevel(): string | null {
        const mesh = this.mesh.get();
        const edit = this.edit;
        if (!mesh || !edit) return 'Edit a mesh first (Tab)';
        const before = edit.clone();
        const made = edit.bevelEdges();
        if (typeof made === 'string') {
            edit.copyFrom(before);
            return made;
        }
        this.write(mesh, edit);
        const { c, pxPerMetre, local } = this.measure(mesh, made.from);
        const start = this.viewport.pointerAt;
        const d0 = Math.hypot(start.x - c.x, start.y - c.y);
        const input: TransformInput = { axis: null, plane: false, typed: '', snap: false };
        this.runModal(input, {
            axes: false,
            update: (at) => {
                const typed = input.typed === '' || input.typed === '-' ? null : Number(input.typed);
                let width = typed ?? Math.max(0, Math.hypot(at.x - c.x, at.y - c.y) - d0) / pxPerMetre;
                if (typed === null && input.snap) width = Math.round(width * 100) / 100;
                width = Math.min(Math.max(0, width), made.max / local);
                made.verts.forEach((i, k) => { for (let a = 0; a < 3; a++) edit.positions[i * 3 + a] = made.from[k][a] + made.dirs[k][a] * width * local; });
                writePositions(mesh, edit, made.verts);
                this.viewport.updateEditPositions(made.verts);
                return `Bevel: ${+width.toFixed(4)} m${width >= made.max / local - 1e-9 ? ' (as wide as it goes)' : ''}  ·  move away from the middle, or type a width; click or Enter applies, Esc cancels`;
            },
            confirm: () => {
                edit.recomputeNormals(made.verts);
                this.record('Bevel', mesh, edit, before, edit.clone());
            },
            cancel: () => {
                edit.copyFrom(before);
                this.write(mesh, edit);
            },
        });
        return null;
    }

    /**
     * Loop cut (Ctrl+R): the ring across quads from the edge under the pointer shows where it
     * cuts; the wheel or a typed number sets how many cuts; a click cuts. Returns why it can't
     * start, or null.
     */
    loopCut(): string | null {
        const mesh = this.mesh.get();
        const edit = this.edit;
        if (!mesh || !edit) return 'Edit a mesh first (Tab)';
        const v = this.viewport;
        let cuts = 1;
        let typed = '';
        let edge: number | null = null;
        let at = v.pointerAt;
        const update = () => {
            edge = v.pickElement(at.x, at.y, 'edge');
            const count = typed ? Math.max(1, Math.min(64, Number(typed) || 1)) : cuts;
            v.setEditPreview(edge === null ? null : edit.loopCutPreview(edge, count));
            this.status.set(`Loop cut: ${plural(count, 'cut')}${edge === null ? ' (point at an edge)' : ''}  ·  the wheel or a number sets how many; click cuts, Esc cancels`);
        };
        v.beginModal({
            move: (x, y) => { at = { x, y }; update(); },
            wheel: (steps) => { typed = ''; cuts = Math.max(1, Math.min(64, cuts + steps)); update(); },
            key: (e) => {
                if (/^[0-9]$/.test(e.key)) typed += e.key;
                else if (e.key === 'Backspace') typed = typed.slice(0, -1);
                else if (e.key === '+' || e.key === '=' || e.key === 'PageUp') { typed = ''; cuts = Math.min(64, cuts + 1); }
                else if (e.key === '-' || e.key === 'PageDown') { typed = ''; cuts = Math.max(1, cuts - 1); }
                else return;
                update();
            },
            confirm: () => {
                this.status.set('');
                v.setEditPreview(null);
                const count = typed ? Math.max(1, Math.min(64, Number(typed) || 1)) : cuts;
                const e = edge;
                if (e !== null) this.modify('Loop cut', (m) => m.loopCut(e, count).length > 0);
            },
            cancel: () => { this.status.set(''); v.setEditPreview(null); },
        });
        update();
        return null;
    }

    /** a region's middle on screen, how many pixels a metre is there, and the mesh's own scale */
    private measure(mesh: Mesh, points: [number, number, number][]) {
        const v = this.viewport;
        mesh.updateWorldMatrix(true, false);
        const centre = new Vector3();
        for (const p of points) centre.add(new Vector3(...p));
        centre.divideScalar(Math.max(1, points.length)).applyMatrix4(mesh.matrixWorld);
        const cam = v.view.camera;
        const toScreen = (p: Vector3) => { const q = p.clone().project(cam); return { x: (q.x + 1) / 2 * v.size.width, y: (1 - q.y) / 2 * v.size.height }; };
        const c = toScreen(centre);
        const right = new Vector3().setFromMatrixColumn(cam.matrixWorld, 0).normalize();
        const r = toScreen(centre.clone().add(right));
        const scale = new Vector3().setFromMatrixScale(mesh.matrixWorld);
        return {
            c,
            pxPerMetre: Math.max(1e-6, Math.hypot(r.x - c.x, r.y - c.y)),
            local: 1 / Math.max(1e-9, (Math.abs(scale.x) + Math.abs(scale.y) + Math.abs(scale.z)) / 3),
        };
    }

    /**
     * Runs a modal tool: the pointer and keys go to it (X/Y/Z and Shift+X/Y/Z set an axis unless
     * `axes` is false, N the normal, numbers are typed, Ctrl steps) until it applies or cancels.
     */
    private runModal(input: TransformInput, tool: { update(at: { x: number; y: number }): string; confirm(): void; cancel(): void; axes?: boolean }): void {
        const v = this.viewport;
        let at = v.pointerAt;
        const update = () => this.status.set(tool.update(at));
        v.beginModal({
            move: (x, y, e) => { at = { x, y }; input.snap = e.ctrlKey || e.metaKey; update(); },
            key: (e) => {
                const k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
                if (tool.axes !== false && (k === 'x' || k === 'y' || k === 'z' || k === 'n')) {
                    const axis = k === 'n' ? 'normal' : (k as Axis);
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
            confirm: () => { this.status.set(''); tool.confirm(); },
            cancel: () => { this.status.set(''); tool.cancel(); },
        });
        update();
    }

    /** an undo step for a change of the mesh: from one copy of it to another */
    private record(label: string, mesh: Mesh, edit: EditMesh, before: EditMesh, after: EditMesh): void {
        this.history.push({
            label,
            apply: () => { edit.copyFrom(after); this.write(mesh, edit); },
            revert: () => { edit.copyFrom(before); this.write(mesh, edit); },
        });
    }

    /**
     * Writes the edit mesh into the mesh's geometry, with no undo step, for a tool showing its
     * change as it goes (moving UVs); the tool then makes the step with {@link modify}.
     */
    preview(): void {
        const mesh = this.mesh.get();
        const edit = this.edit;
        if (!mesh || !edit) return;
        const geometry = edit.toGeometry();
        mesh.geometry.dispose();
        mesh.geometry.copy(geometry);
        geometry.dispose();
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

    /**
     * Puts edit mode aside, as it is, for another model to use it: the mesh edited, the select
     * mode and the undo history. {@link EditMode.resume} brings it back. Edit mode is then in
     * object mode, with a new, empty history.
     */
    suspend(): EditModeState {
        const state: EditModeState = { mesh: this.mesh.get(), selectMode: this.selectMode.get(), history: this.hist };
        this.mesh.set(null);
        this.viewport.setEdit(null);
        this.hist = new History();
        this.offHistory = this.watch(this.hist);
        this.changed.set(this.changed.get() + 1);
        return state;
    }

    /** Takes up edit mode as {@link EditMode.suspend} put it aside (the model it was for is shown). */
    resume(state: EditModeState): void {
        this.hist = state.history;
        this.offHistory = this.watch(this.hist);
        this.selectMode.set(state.selectMode);
        this.mesh.set(state.mesh);
        if (state.mesh) {
            const edit = this.editMeshOf(state.mesh);
            this.viewport.setEdit(state.mesh, edit);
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
