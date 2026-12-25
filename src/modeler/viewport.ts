import {
    AnimationMixer, Box3, BoxHelper, Matrix4, DirectionalLight, GridHelper, Group, HemisphereLight, LineBasicMaterial, Mesh,
    MeshBasicMaterial, MeshStandardMaterial, PMREMGenerator, Raycaster, Scene, Sphere, Vector2, Vector3, WebGLRenderer,
    BufferGeometry, Float32BufferAttribute, LineSegments, type AnimationAction, type AnimationClip, type Material, type Object3D,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Signal } from '../signal';
import { DEFAULT_NAVIGATION, type NavigationSettings, ViewNavigation } from '../input/navigation';
import { EditorCamera, type ViewInsets } from '../three/editor-camera';
import { EditView, type ScreenRect } from './edit-view';
import type { EditMesh, SelectMode } from './mesh';
import type { ModelDoc } from './model';
import { armatureOf, isArmature, isBone } from './armature';
import { BoneView } from './bone-view';
import type { ArmatureEdit } from './armature-edit';

/**
 * How the viewport draws the model: with its materials (lit, as in a game), in one plain grey
 * material to see the shape, or as wireframe.
 *
 * @category Modeler
 */
export type Shading = 'material' | 'solid' | 'wireframe';

/** The views of the View menu (and the numpad), as in Blender. @category Modeler */
/**
 * A modal tool (as Blender's G, R and S) has the pointer and the keys until it ends: the pointer
 * moves it, a left click or Enter applies it, a right click or Escape cancels it.
 *
 * @category Modeler
 */
export interface ModalHandlers {
    /** the pointer moved to (x, y), CSS px on the canvas */
    move(x: number, y: number, e: PointerEvent): void;
    /** a key, other than Enter and Escape */
    key(e: KeyboardEvent): void;
    /** the wheel turned (up: `steps` > 0); without this, the wheel zooms as usual */
    wheel?(steps: number): void;
    confirm(): void;
    cancel(): void;
}

export type ViewSide = 'front' | 'back' | 'right' | 'left' | 'top' | 'bottom';

const SIDES: Record<ViewSide, [yaw: number, pitch: number]> = {
    front: [0, 0], back: [Math.PI, 0], right: [Math.PI / 2, 0], left: [-Math.PI / 2, 0], top: [0, Math.PI / 2], bottom: [0, -Math.PI / 2],
};

const isTyping = (t: EventTarget | null) =>
    t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Where a view looks from: see {@link ModelViewport.viewState}. @category Modeler */
export interface ModelViewState {
    target: [number, number, number];
    yaw: number;
    pitch: number;
    zoom: number;
    projection: 'orthographic' | 'perspective';
}

/**
 * The modeler's view of its model: the canvas, a camera that moves as Blender's does, the ground
 * grid and axes, lighting for PBR materials, outlines of what's selected, clicking to select, and
 * animation playback.
 *
 * Moving the view follows {@link NavigationSettings} (see {@link ModelViewport.navigation}): by default
 * Blender's middle-drag orbits, Shift+middle-drag pans, Ctrl+middle-drag or the mouse wheel zooms;
 * Alt+left-drag orbits and Alt+Shift+left-drag pans; two fingers on a trackpad orbit (Shift: pan)
 * and a pinch zooms. Holding the right button looks around, with WASD (Q and E down and up) to fly.
 * A click selects, Shift+click adds or takes away.
 *
 * @category Modeler
 */
export class ModelViewport {
    readonly renderer: WebGLRenderer;
    readonly canvas: HTMLCanvasElement;
    readonly view = new EditorCamera({ projection: 'perspective', fov: 50 });
    readonly shading = new Signal<Shading>('material');
    readonly showGrid = new Signal(true);
    /** the clip playing, if any */
    readonly playing = new Signal<AnimationClip | null>(null);
    /** screen edges covered by panels, CSS px: framing keeps clear of them */
    insets: ViewInsets = { l: 0, r: 0, t: 0, b: 0 };
    /** a click picked `object` (null: nothing), Shift held or not */
    onPick: ((object: Object3D | null, add: boolean) => void) | null = null;
    /** X-ray, in edit mode: elements behind the mesh show through and are picked */
    readonly xray = new Signal(false);
    /** in edit mode, each face's normal drawn as a short line */
    readonly showNormals = new Signal(false);
    /** in edit mode, a click picked an element of the edit mesh's mode (null: nothing), Shift held or not */
    onEditPick: ((element: number | null, add: boolean) => void) | null = null;
    /** in edit mode, a box was dragged: Shift adds to the selection, Ctrl takes away */
    onBoxSelect: ((rect: ScreenRect, how: 'set' | 'add' | 'subtract') => void) | null = null;
    /** the bones of armatures, drawn in front of the model */
    readonly showBones = new Signal(true);
    /** the armature in pose mode: a click picks its bones */
    posing: Object3D | null = null;
    /** the armature being edited: clicks and boxes pick its joints */
    armatureEdit: ArmatureEdit | null = null;
    /** in armature edit mode, a click: the joints under it (null: none) */
    onJointPick: ((joints: string[] | null, add: boolean) => void) | null = null;
    /** the bones' drawing (and picking) */
    readonly bones = new BoneView();
    private selected: Object3D[] = [];

    private readonly scene = new Scene();
    private readonly overlay = new Scene();
    private readonly grid = new Group();
    private readonly outlines = new Map<Object3D, BoxHelper>();
    /** a mirror modifier's mirrored copies of a mesh, drawn (and picked) as part of it */
    private readonly mirrored = new Map<Mesh, Mesh[]>();
    private readonly mirrors = new Group();
    private readonly solid = new MeshStandardMaterial({ color: 0xb8bcc6, roughness: 0.65, metalness: 0 });
    private readonly wire = new MeshBasicMaterial({ color: 0x9aa4ba, wireframe: true });
    private readonly raycaster = new Raycaster();
    private readonly held = new Set<string>();
    private doc: ModelDoc | null = null;
    private edit: EditView | null = null;
    private modal: ModalHandlers | null = null;
    private readonly pointer = { x: 0, y: 0, over: false };
    private readonly box: HTMLDivElement;
    private mixer: AnimationMixer | null = null;
    private action: AnimationAction | null = null;
    private width = 0;
    private height = 0;
    private frameId = 0;
    private last = 0;
    private looking = false;
    private tween: { from: Vector3; to: Vector3; zoomFrom: number; zoomTo: number; t: number } | null = null;
    private readonly off: (() => void)[] = [];
    /** orbiting, panning, zooming and looking around, by the controls settings */
    readonly navigation: ViewNavigation;

    /** @param controls how the view is moved (shared with other views, and the Controls panel); default {@link DEFAULT_NAVIGATION} */
    constructor(readonly container: HTMLElement, controls: Signal<NavigationSettings> = new Signal({ ...DEFAULT_NAVIGATION })) {
        this.renderer = new WebGLRenderer({ antialias: true });
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        this.renderer.autoClear = false;
        this.renderer.setClearColor(0x2a2d34);
        this.canvas = this.renderer.domElement;
        this.canvas.className = 'modeler-canvas';
        this.canvas.tabIndex = 0;
        container.append(this.canvas);

        // lighting for PBR: a soft room around it, a sun, and some light from the sky
        const pmrem = new PMREMGenerator(this.renderer);
        this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        this.scene.environmentIntensity = 0.6;
        pmrem.dispose();
        const sun = new DirectionalLight(0xffffff, 1.6);
        sun.position.set(3, 5, 4);
        this.scene.add(sun, new HemisphereLight(0xdde6ff, 0x30333a, 0.5));
        this.scene.add(this.mirrors);

        // the ground grid, with the X axis red and the Z axis blue
        const grid = new GridHelper(20, 20, 0x4a4f5c, 0x3a3e48);
        (grid.material as LineBasicMaterial).transparent = true;
        (grid.material as LineBasicMaterial).opacity = 0.7;
        const axes = new BufferGeometry();
        axes.setAttribute('position', new Float32BufferAttribute([-10, 0, 0, 10, 0, 0, 0, 0, -10, 0, 0, 10], 3));
        axes.setAttribute('color', new Float32BufferAttribute([0.85, 0.3, 0.35, 0.85, 0.3, 0.35, 0.3, 0.5, 0.9, 0.3, 0.5, 0.9], 3));
        this.grid.add(grid, new LineSegments(axes, new LineBasicMaterial({ vertexColors: true })));

        // from a few millimetres (a Synty prop in centimetres) to whole buildings
        this.view.minZoom = 0.05;
        this.view.maxZoom = 1e6;
        this.view.target.set(0, 0.5, 0);
        this.view.yaw = 0.6;
        this.view.pitch = 0.4;
        this.view.zoom = 120;

        this.off.push(this.shading.subscribe((s) => {
            this.scene.overrideMaterial = s === 'solid' ? this.solid : s === 'wireframe' ? this.wire : null;
        }));
        this.off.push(this.xray.subscribe((on) => this.edit?.setXray(on)));
        this.off.push(this.showNormals.subscribe((on) => this.edit?.showNormals(on)));
        this.box = document.createElement('div');
        this.box.className = 'modeler-box-select';
        this.box.hidden = true;
        container.append(this.box);
        this.listen();
        const moved = () => { this.tween = null; };
        this.navigation = new ViewNavigation(this.canvas, {
            orbit: (dx, dy) => { moved(); this.view.rotate(dx, dy); },
            pan: (dx, dy) => { moved(); this.view.pan(dx, dy); },
            zoom: (f, x, y) => { moved(); this.view.zoomAt(x, y, f); },
            look: (dx, dy) => { moved(); this.view.look(dx, dy); },
        }, {
            settings: controls,
            // (a running tool that takes the wheel: it steps the tool, not the view)
            paused: () => !!this.modal,
            onLook: (on) => {
                this.looking = on;
                if (!on) this.held.clear();
            },
        });
        this.resize();
    }

    /* ── edit mode ─────────────────────────────────────────────── */

    /**
     * Edits a mesh of the model (its vertices, edges and faces drawn, and picked), or stops (null).
     * Playback stops, so the mesh is in its rest pose.
     */
    setEdit(mesh: Mesh | null, edit?: EditMesh): void {
        if (this.modal && this.edit && this.edit.mesh !== mesh) this.endModal(false);
        this.edit?.dispose();
        this.edit = null;
        if (!mesh || !edit) return;
        this.play(null);
        this.doc?.root.updateMatrixWorld(true);
        this.edit = new EditView(mesh, edit);
        this.edit.setXray(this.xray.get());
        this.edit.showNormals(this.showNormals.get());
    }

    /** The mesh being edited, if any. */
    get editing(): Mesh | null {
        return this.edit?.mesh ?? null;
    }

    /** Shows these vertices of the edit mesh where the mesh has them now, after they moved. */
    updateEditPositions(verts: Iterable<number>): void {
        this.edit?.updatePositions(verts);
    }

    /** The view's size, CSS px. */
    get size(): { width: number; height: number } {
        return { width: this.width, height: this.height };
    }

    /** Where the pointer is on the canvas (CSS px), or its middle when it isn't over it. */
    get pointerAt(): { x: number; y: number } {
        return this.pointer.over ? { x: this.pointer.x, y: this.pointer.y } : { x: this.width / 2, y: this.height / 2 };
    }

    /** Hands the pointer and keys to a modal tool until it applies or cancels. */
    beginModal(handlers: ModalHandlers): void {
        this.modal?.cancel();
        this.modal = handlers;
        this.canvas.focus();
    }

    /** Whether a modal tool is running: other shortcuts wait. */
    get modalActive(): boolean {
        return this.modal !== null;
    }

    /** Ends the running tool (G, R, S…): applied, or cancelled. */
    endModal(apply: boolean): void {
        const m = this.modal;
        this.modal = null;
        if (apply) m?.confirm(); else m?.cancel();
    }

    /** Draws the edit mesh's selection again, after it changed. */
    refreshEdit(): void {
        this.edit?.refresh();
    }

    /** The element of the edit mesh's mode at a screen point (CSS px), as a click picks it. */
    pickElement(x: number, y: number, mode?: SelectMode): number | null {
        return this.edit ? this.edit.pick(x, y, this.renderer, this.view.camera, this.width, this.height, mode) : null;
    }

    /** Shows a tool's preview over the edit mesh: line segments in its space, or none. */
    setEditPreview(segments: ArrayLike<number> | null): void {
        this.edit?.setPreview(segments);
    }

    /** The elements of the edit mesh's mode in a screen rectangle (CSS px), as a box selects them. */
    elementsIn(rect: ScreenRect): number[] {
        return this.edit ? this.edit.inRect(rect, this.renderer, this.view.camera, this.width, this.height) : [];
    }

    /** Frames the selected elements (all of the mesh when none are). */
    frameElements(animate = true): void {
        if (!this.edit) return;
        const box = this.edit.selectionBox();
        if (box.isEmpty()) return this.frame([this.edit.mesh], animate);
        this.frameSphere(box.getBoundingSphere(new Sphere()), animate);
    }

    /** The model shown, or none. Playback stops. */
    setModel(doc: ModelDoc | null): void {
        this.setEdit(null);
        this.play(null);
        if (this.doc) this.scene.remove(this.doc.root);
        for (const mesh of [...this.mirrored.keys()]) this.setMirror(mesh, []);
        this.doc = doc;
        this.mixer = doc ? new AnimationMixer(doc.root) : null;
        if (doc) this.scene.add(doc.root);
        this.select([]);
    }

    /**
     * Draws a mesh mirrored across its own axes (a mirror modifier's result, as you edit): a copy
     * for each mix of them, following the mesh, its geometry and its material. None: no mirror.
     */
    setMirror(mesh: Mesh, axes: ('x' | 'y' | 'z')[]): void {
        for (const copy of this.mirrored.get(mesh) ?? []) copy.removeFromParent();
        this.mirrored.delete(mesh);
        if (!axes.length) return;
        const copies: Mesh[] = [];
        // each mix of the axes: X; Y; X and Y…
        for (let mask = 1; mask < 1 << axes.length; mask++) {
            const scale = { x: 1, y: 1, z: 1 };
            axes.forEach((a, i) => { if (mask & (1 << i)) scale[a] = -1; });
            const copy = new Mesh(mesh.geometry, mesh.material);
            copy.matrixAutoUpdate = false;
            copy.userData.mirrorOf = mesh;
            copy.userData.mirrorScale = new Matrix4().makeScale(scale.x, scale.y, scale.z);
            copies.push(copy);
            this.mirrors.add(copy);
        }
        this.mirrored.set(mesh, copies);
    }

    /** keeps the mirrored copies on their meshes: where they are, what they're made of, if shown */
    private updateMirrors(): void {
        for (const [mesh, copies] of this.mirrored) {
            let inModel = false;
            for (let at: Object3D | null = mesh; at; at = at.parent) if (at === this.doc?.root) inModel = true;
            mesh.updateWorldMatrix(true, false);
            for (const copy of copies) {
                copy.visible = inModel && visible(mesh);
                copy.geometry = mesh.geometry;
                copy.material = mesh.material;
                copy.matrix.multiplyMatrices(mesh.matrixWorld, copy.userData.mirrorScale as Matrix4);
                copy.matrixWorld.copy(copy.matrix);
            }
        }
    }

    /** Outlines these objects (bones and armatures show it in the bones' colours instead). */
    select(objects: Object3D[]): void {
        this.selected = objects;
        const keep = new Set(objects.filter((o) => !isBone(o) && !isArmature(o)));
        for (const [o, box] of this.outlines) {
            if (keep.has(o)) continue;
            box.removeFromParent();
            box.dispose();
            this.outlines.delete(o);
        }
        objects.forEach((o, i) => {
            if (this.outlines.has(o) || !keep.has(o)) return;
            // the last one picked (the active one) brighter, as in Blender
            const box = new BoxHelper(o, i === objects.length - 1 ? 0xffa040 : 0xd06a20);
            this.outlines.set(o, box);
            this.overlay.add(box);
        });
    }

    /** Plays a clip of the model, looping; null stops (the model goes back to its rest pose). */
    play(clip: AnimationClip | null): void {
        this.action?.stop();
        this.action = null;
        if (clip && this.mixer) this.action = this.mixer.clipAction(clip).reset().play();
        if (!clip) this.mixer?.stopAllAction();
        this.playing.set(clip);
    }

    /* ── the loop ──────────────────────────────────────────────── */

    start(): void {
        if (this.frameId) return;
        this.last = 0;
        const loop = (now: number) => {
            this.frameId = requestAnimationFrame(loop);
            const dt = this.last ? Math.min((now - this.last) / 1000, 0.1) : 0;
            this.last = now;
            this.step(dt);
        };
        this.frameId = requestAnimationFrame(loop);
    }

    stop(): void {
        cancelAnimationFrame(this.frameId);
        this.frameId = 0;
    }

    /** One frame: camera controls, animation, then drawing. */
    step(dt: number): void {
        this.resize();
        this.flyStep(dt);
        this.tweenStep(dt);
        this.mixer?.update(dt);
        this.updateMirrors();
        const r = this.renderer;
        const cam = this.view.camera;
        r.clear();
        if (this.showGrid.get()) {
            // cells of a power of ten that suits how close the view is: 1 m, 10 cm, 1 cm…
            this.grid.scale.setScalar(10 ** Math.round(Math.log10(Math.max(1e-4, this.view.distance) / 8)));
            r.render(this.grid, cam);
        }
        r.render(this.scene, cam);
        this.layOutBones();
        if (this.bones.count) {
            r.clearDepth();
            r.render(this.bones.scene, cam);
        }
        if (this.edit) {
            r.clearDepth();
            this.edit.draw(r, cam);
        }
        for (const [o, box] of this.outlines) box.setFromObject(o);
        r.clearDepth();
        if (!this.edit) r.render(this.overlay, cam);
    }

    private resize(): void {
        const w = Math.max(1, this.container.clientWidth);
        const h = Math.max(1, this.container.clientHeight);
        if (w === this.width && h === this.height) return;
        this.width = w;
        this.height = h;
        this.renderer.setSize(w, h, false);
        this.view.resize(w, h);
    }

    /* ── picking and framing ───────────────────────────────────── */

    private layOutBones(): void {
        const edit = this.armatureEdit;
        const root = this.doc && (this.showBones.get() || edit) ? this.doc.root : null;
        if (edit) {
            const joints = edit.joints().map((j) => ({ position: j.position, selected: edit.selection.has(j.key) }));
            this.bones.update(root, { selected: new Set(edit.selectedBones()), active: null, posing: edit.armature, joints });
            return;
        }
        this.bones.update(root, { selected: new Set(this.selected), active: this.selected[this.selected.length - 1] ?? null, posing: this.posing });
    }

    /** In armature edit mode, the joints inside a rectangle on screen. */
    jointsInRect(rect: ScreenRect): string[] {
        return this.armatureEdit ? this.armatureEdit.inRect(rect, this.view.camera, this.width, this.height) : [];
    }

    /**
     * The model's object under a screen point (CSS px on the canvas). Bones go first, as they're
     * drawn in front: in pose mode a bone of the posed armature (or nothing), else a bone's
     * armature; then the mesh hit first.
     */
    pick(x: number, y: number): Object3D | null {
        if (!this.doc) return null;
        this.layOutBones();
        const bone = this.bones.pick(x, y, this.view.camera, this.width, this.height);
        if (this.posing) return bone && armatureOf(bone) === this.posing ? bone : null;
        if (bone) return armatureOf(bone);
        const ndc = new Vector2((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1);
        this.raycaster.setFromCamera(ndc, this.view.camera);
        this.updateMirrors();
        const hits = this.raycaster.intersectObjects([this.doc.root, this.mirrors], true).filter((h) => (h.object as Mesh).isMesh && visible(h.object));
        // a mirrored copy is picked as its mesh
        const o = hits[0]?.object;
        return (o?.userData.mirrorOf as Object3D | undefined) ?? o ?? null;
    }

    /** Moves the camera, smoothly, to frame these objects (default: the whole model), clear of the panels. */
    frame(objects?: Object3D[], animate = true): void {
        const box = new Box3();
        const list = objects?.length ? objects : this.doc ? [this.doc.root] : [];
        for (const o of list) box.expandByObject(o, true);
        // mirrored copies are part of what they mirror
        this.updateMirrors();
        for (const [mesh, copies] of this.mirrored) {
            if (!list.some((o) => { for (let at: Object3D | null = mesh; at; at = at.parent) if (at === o) return true; return false; })) continue;
            for (const c of copies) if (c.visible) box.expandByObject(c, true);
        }
        this.frameSphere(box.isEmpty() ? new Sphere(new Vector3(0, 0.5, 0), 1) : box.getBoundingSphere(new Sphere()), animate);
    }

    private frameSphere(sphere: Sphere, animate: boolean): void {
        const from = this.view.target.clone();
        const zoomFrom = this.view.zoom;
        this.view.frameSphere(sphere.center, Math.max(0.01, sphere.radius) * 1.1, this.insets, 32, 1e5);
        if (!animate) return;
        this.tween = { from, to: this.view.target.clone(), zoomFrom, zoomTo: this.view.zoom, t: 0 };
        this.view.target.copy(from);
        this.view.zoom = zoomFrom;
        this.view.update();
    }

    /** Looks from one side (front, top…), as numpad 1, 3 and 7 do. */
    viewFrom(side: ViewSide): void {
        [this.view.yaw, this.view.pitch] = SIDES[side];
        this.view.update();
    }

    /** Where the view looks from, to come back to (each model open in a tab keeps its own). */
    viewState(): ModelViewState {
        const v = this.view;
        const t = this.tween;
        return { target: (t ? t.to : v.target).toArray(), yaw: v.yaw, pitch: v.pitch, zoom: t ? t.zoomTo : v.zoom, projection: v.projection };
    }

    /** Looks from where {@link ModelViewport.viewState} said. */
    setViewState(state: ModelViewState): void {
        this.tween = null;
        const v = this.view;
        v.target.fromArray(state.target);
        v.yaw = state.yaw;
        v.pitch = state.pitch;
        v.zoom = state.zoom;
        v.projection = state.projection;
        v.update();
    }

    /** Switches between perspective and orthographic, as numpad 5 does. */
    toggleProjection(): void {
        this.view.projection = this.view.projection === 'perspective' ? 'orthographic' : 'perspective';
    }

    private tweenStep(dt: number): void {
        const t = this.tween;
        if (!t) return;
        t.t = Math.min(1, t.t + dt / 0.3);
        const k = 1 - Math.pow(1 - t.t, 3);
        this.view.target.lerpVectors(t.from, t.to, k);
        this.view.zoom = t.zoomFrom + (t.zoomTo - t.zoomFrom) * k;
        this.view.update();
        if (t.t >= 1) this.tween = null;
    }

    /* ── input ─────────────────────────────────────────────────── */

    private flyStep(dt: number): void {
        if (!this.looking) return;
        const axis = (neg: string, pos: string) => (this.held.has(pos) ? 1 : 0) - (this.held.has(neg) ? 1 : 0);
        const fast = this.held.has('ShiftLeft') || this.held.has('ShiftRight') ? 3 : 1;
        // fly speed follows how far away the target is, so small models aren't flown past
        const d = Math.max(0.2, this.view.distance) * 0.8 * fast * dt;
        const f = axis('KeyS', 'KeyW');
        const r = axis('KeyA', 'KeyD');
        const u = axis('KeyQ', 'KeyE');
        if (f || r || u) {
            this.tween = null;
            this.view.fly(f * d, r * d, u * d);
        }
    }

    private listen(): void {
        const c = this.canvas;
        let down: { button: number; alt: boolean; x: number; y: number } | null = null;
        let moved = 0;
        let boxing = false;
        const boxRect = (e: PointerEvent): ScreenRect => ({ x0: down!.x, y0: down!.y, x1: e.offsetX, y1: e.offsetY });

        const onDown = (e: PointerEvent) => {
            c.focus();
            if (this.modal && (e.button === 0 || e.button === 2)) {
                // a left click applies the tool, a right click cancels it
                e.preventDefault();
                this.endModal(e.button === 0);
                down = null;
                return;
            }
            down = { button: e.button, alt: e.altKey, x: e.offsetX, y: e.offsetY };
            moved = 0;
            boxing = false;
            if ((this.edit || this.armatureEdit) && e.button === 0 && !e.altKey) c.setPointerCapture(e.pointerId);
            if (e.button === 1) e.preventDefault(); // no auto-scroll (the navigation drags)
        };
        const onMove = (e: PointerEvent) => {
            this.pointer.x = e.offsetX;
            this.pointer.y = e.offsetY;
            this.pointer.over = true;
            if (this.modal) {
                this.modal.move(e.offsetX, e.offsetY, e);
                if (!down) return;
            }
            if (!down) return;
            moved += Math.abs(e.movementX) + Math.abs(e.movementY);
            // (drags that move the view are the navigation's)
            if (down.button === 0 && !down.alt) {
                // left-drag in edit mode: a box to select in
                if ((!this.edit && !this.armatureEdit) || moved < 4) return;
                boxing = true;
                const r = boxRect(e);
                Object.assign(this.box.style, {
                    left: `${Math.min(r.x0, r.x1)}px`, top: `${Math.min(r.y0, r.y1)}px`,
                    width: `${Math.abs(r.x1 - r.x0)}px`, height: `${Math.abs(r.y1 - r.y0)}px`,
                });
                this.box.hidden = false;
            }
        };
        const onUp = (e: PointerEvent) => {
            if (!down) return;
            if (boxing) {
                this.box.hidden = true;
                if (e.type === 'pointerup') this.onBoxSelect?.(boxRect(e), e.shiftKey ? 'add' : e.ctrlKey || e.metaKey ? 'subtract' : 'set');
            } else if (down.button === 0 && !down.alt && moved < 4 && e.type === 'pointerup') {
                if (this.armatureEdit) this.onJointPick?.(this.armatureEdit.pick(e.offsetX, e.offsetY, this.view.camera, this.width, this.height), e.shiftKey);
                else if (this.edit) this.onEditPick?.(this.pickElement(e.offsetX, e.offsetY), e.shiftKey);
                else this.onPick?.(this.pick(e.offsetX, e.offsetY), e.shiftKey);
            }
            boxing = false;
            down = null;
        };
        // (the wheel moves the view through the navigation; a running tool may step with it instead)
        const onWheel = (e: WheelEvent) => {
            if (!this.modal) return;
            e.preventDefault();
            if (this.modal.wheel && e.deltaY !== 0) this.modal.wheel(e.deltaY < 0 ? 1 : -1);
        };
        const onModalKey = (e: KeyboardEvent) => {
            if (!this.modal) return;
            e.preventDefault();
            // (the modeler's own keys listen on the window too: Escape ending a tool isn't also "select none")
            e.stopImmediatePropagation();
            if (e.key === 'Enter') this.endModal(true);
            else if (e.key === 'Escape') this.endModal(false);
            else this.modal.key(e);
        };
        const onLeave = () => { this.pointer.over = false; };
        const onKeyDown = (e: KeyboardEvent) => {
            if (isTyping(e.target) || !this.looking) return;
            this.held.add(e.code);
            e.preventDefault();
        };
        const onKeyUp = (e: KeyboardEvent) => this.held.delete(e.code);
        const onBlur = () => this.held.clear();
        const noMenu = (e: Event) => e.preventDefault();

        c.addEventListener('pointerdown', onDown);
        c.addEventListener('pointerleave', onLeave);
        addEventListener('keydown', onModalKey, { capture: true });
        c.addEventListener('pointermove', onMove);
        c.addEventListener('pointerup', onUp);
        c.addEventListener('pointercancel', onUp);
        c.addEventListener('wheel', onWheel, { passive: false });
        c.addEventListener('contextmenu', noMenu);
        addEventListener('keydown', onKeyDown);
        addEventListener('keyup', onKeyUp);
        addEventListener('blur', onBlur);
        this.off.push(() => {
            c.removeEventListener('pointerdown', onDown);
            c.removeEventListener('pointerleave', onLeave);
            removeEventListener('keydown', onModalKey, { capture: true });
            c.removeEventListener('pointermove', onMove);
            c.removeEventListener('pointerup', onUp);
            c.removeEventListener('pointercancel', onUp);
            c.removeEventListener('wheel', onWheel);
            c.removeEventListener('contextmenu', noMenu);
            removeEventListener('keydown', onKeyDown);
            removeEventListener('keyup', onKeyUp);
            removeEventListener('blur', onBlur);
        });
    }

    /** Whether the right mouse button is held (flying): shortcuts on letter keys wait. */
    get flying(): boolean {
        return this.looking;
    }

    dispose(): void {
        this.bones.dispose();
        this.stop();
        this.setEdit(null);
        this.setModel(null);
        this.box.remove();
        for (const off of this.off) off();
        this.navigation.dispose();
        this.scene.environment?.dispose();
        for (const m of [this.solid, this.wire] as Material[]) m.dispose();
        this.renderer.dispose();
        this.canvas.remove();
    }
}

/** whether an object and all its parents are visible */
function visible(o: Object3D): boolean {
    for (let at: Object3D | null = o; at; at = at.parent) if (!at.visible) return false;
    return true;
}

