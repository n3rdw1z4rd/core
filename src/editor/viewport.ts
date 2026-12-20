import {
    Box3, BoxHelper, Color, GridHelper, LineBasicMaterial, Mesh, MeshBasicMaterial, Object3D, OctahedronGeometry, PCFShadowMap,
    Raycaster, Scene, Sphere, Vector2, Vector3, WebGLRenderer, type OrthographicCamera, type PerspectiveCamera,
} from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { activeCamera } from '../engine/builtins';
import { Signal } from '../signal';
import type { ThreeEntity } from '../three/ecs';
import { EditorCamera, type ViewInsets } from '../three/editor-camera';
import { pickEntity } from '../three/picking';
import type { Vec3 } from '../three/world';
import { ColliderOutlines } from './collider-outlines';
import type { EditorSession, TransformKey } from './session';

/** What the gizmo does to the selection. @category Editor */
export type GizmoMode = 'translate' | 'rotate' | 'scale';

const MARKER_COLORS: Record<string, string> = { Light: '#ffd166', Camera: '#5ab0ff', empty: '#a0a8b8' };
const isTyping = (t: EventTarget | null) =>
    t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/**
 * The editor's view of the running game: the canvas, the editor camera (fly, orbit, pan, zoom),
 * the grid, the gizmo, the selection outline, markers for things that have no shape (lights,
 * cameras, empties), clicking to select, and the frame loop that runs the game.
 *
 * Controls: hold the right mouse button to look around and fly with WASD (Q/E down and up, Shift
 * faster, the wheel sets the speed); middle-drag pans; Alt-drag orbits; the wheel zooms; a click
 * selects; F frames the selection.
 *
 * @category Editor
 */
export class Viewport {
    readonly renderer: WebGLRenderer;
    readonly canvas: HTMLCanvasElement;
    readonly view = new EditorCamera({ projection: 'perspective', fov: 50 });
    /** called when a click picks the entity that's already selected (the editor reopens the inspector) */
    onSelectAgain: ((uuid: string) => void) | null = null;
    /** what the gizmo does */
    readonly gizmoMode = new Signal<GizmoMode>('translate');
    /** look through the game's camera instead of the editor's (always, in play mode) */
    readonly gameView = new Signal(false);
    /** fly speed, world units per second */
    readonly flySpeed = new Signal(6);
    /** mouse-look speed, 1 normal */
    readonly lookSensitivity = new Signal(1);
    /** mouse-look up and down reversed */
    readonly invertY = new Signal(false);
    /** show the ground grid */
    readonly showGrid = new Signal(true);
    /** show colliders' outlines */
    readonly showColliders = new Signal(true);
    /** screen edges covered by panels, CSS px: framing keeps clear of them */
    insets: ViewInsets = { l: 0, r: 0, t: 0, b: 0 };

    private readonly grid = new Scene();
    private readonly colliders: ColliderOutlines;
    private readonly overlay = new Scene();
    private readonly gizmo: TransformControls;
    private readonly outline = new BoxHelper(new Object3D(), 0xff8c42);
    private readonly markers = new Map<string, Mesh>();
    private readonly markerGeometry = new OctahedronGeometry(0.18);
    private readonly held = new Set<string>();
    private readonly raycaster = new Raycaster();
    private width = 0;
    private height = 0;
    private frameId = 0;
    private last = 0;
    private looking = false;
    private dragStart: { key: TransformKey; value: Vec3 } | null = null;
    private tween: { from: Vector3; to: Vector3; zoomFrom: number; zoomTo: number; t: number } | null = null;
    private readonly off: (() => void)[] = [];

    constructor(readonly container: HTMLElement, readonly session: EditorSession) {
        this.renderer = new WebGLRenderer({ antialias: true });
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        this.renderer.autoClear = false;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = PCFShadowMap;
        this.canvas = this.renderer.domElement;
        this.canvas.className = 'editor-canvas';
        this.canvas.tabIndex = 0;
        container.append(this.canvas);

        this.colliders = new ColliderOutlines(() => session.runtime);

        this.view.target.set(0, 0.5, 0);
        this.view.yaw = 0.6;
        this.view.pitch = 0.45;
        this.view.zoom = 60;

        const grid = new GridHelper(40, 40, 0x56607a, 0x343b4d);
        (grid.material as LineBasicMaterial).transparent = true;
        (grid.material as LineBasicMaterial).opacity = 0.6;
        this.grid.add(grid);

        this.gizmo = new TransformControls(this.view.camera, this.canvas);
        this.gizmo.setSize(0.9);
        this.overlay.add(this.gizmo.getHelper(), this.outline);
        this.outline.visible = false;
        this.gizmo.addEventListener('dragging-changed', (e) => this.onGizmoDrag((e as unknown as { value: boolean }).value));
        this.gizmo.addEventListener('objectChange', () => {
            const e = this.session.selected();
            if (e) this.session.world.changed(e);
        });

        this.off.push(
            this.gizmoMode.subscribe((m) => this.gizmo.setMode(m)),
            this.session.selection.subscribe(() => this.attach()),
            this.session.treeVersion.subscribe(() => this.attach()),
            this.session.mode.subscribe(() => this.attach()),
        );

        this.listen();
        this.resize();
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

    /** One frame: camera controls, the game, then drawing. */
    step(dt: number): void {
        this.resize();
        this.flyStep(dt);
        this.tweenStep(dt);
        this.session.runtime.update(dt);
        this.render();
    }

    /** The camera the view is drawn with: the game's in play mode or game view, else the editor's. */
    camera(): PerspectiveCamera | OrthographicCamera {
        const game = this.session.mode.get() === 'play' || this.gameView.get();
        return (game && activeCamera(this.session.runtime, this.width / this.height)) || this.view.camera;
    }

    private render(): void {
        const r = this.renderer;
        const settings = this.session.project.get()?.doc.settings;
        r.shadowMap.enabled = settings?.shadows ?? true;
        const ratio = Math.min(devicePixelRatio, settings?.maxPixelRatio ?? 2);
        if (r.getPixelRatio() !== ratio) {
            r.setPixelRatio(ratio);
            r.setSize(this.width, this.height, false);
        }
        const cam = this.camera();
        const editing = cam === this.view.camera;
        r.clear();
        r.render(this.session.world.root, cam);
        if (!editing) return;
        if (this.showGrid.get()) r.render(this.grid, cam);
        if (this.showColliders.get()) {
            this.colliders.sync();
            r.render(this.colliders.scene, cam);
        }
        r.clearDepth();
        this.syncOverlay();
        r.render(this.overlay, cam);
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

    /* ── selection, gizmo, markers ─────────────────────────────── */

    private attach(): void {
        const e = this.session.mode.get() === 'edit' ? this.session.selected() : undefined;
        if (e) this.gizmo.attach(e);
        else this.gizmo.detach();
        this.outline.visible = !!e;
        if (e) this.outline.setFromObject(e);
    }

    private syncOverlay(): void {
        this.gizmo.camera = this.view.camera;
        const e = this.session.selected();
        if (e && this.outline.visible) this.outline.setFromObject(e);

        // a marker for each entity with nothing to see: lights, cameras, empties
        const seen = new Set<string>();
        for (const entity of this.session.world) {
            const comps = entity.userData.components;
            if (comps.Mesh) continue;
            seen.add(entity.uuid);
            let marker = this.markers.get(entity.uuid);
            if (!marker) {
                const kind = comps.Light ? 'Light' : comps.Camera ? 'Camera' : 'empty';
                marker = new Mesh(this.markerGeometry, new MeshBasicMaterial({ color: new Color(MARKER_COLORS[kind]), wireframe: true }));
                marker.userData.entity = entity.uuid;
                this.markers.set(entity.uuid, marker);
                this.overlay.add(marker);
            }
            entity.getWorldPosition(marker.position);
            // the same size on screen at any distance
            const d = marker.position.distanceTo(this.view.eye);
            marker.scale.setScalar(this.view.projection === 'perspective' ? Math.max(0.5, d / 12) : 60 / this.view.zoom);
            marker.visible = entity.visible;
        }
        for (const [uuid, marker] of this.markers) {
            if (seen.has(uuid)) continue;
            marker.removeFromParent();
            (marker.material as MeshBasicMaterial).dispose();
            this.markers.delete(uuid);
        }
    }

    private onGizmoDrag(dragging: boolean): void {
        const e = this.session.selected();
        if (!e) return;
        const key: TransformKey = this.gizmoMode.get() === 'translate' ? 'position' : this.gizmoMode.get() === 'rotate' ? 'rotation' : 'scale';
        const read = (): Vec3 => (key === 'rotation' ? [e.rotation.x, e.rotation.y, e.rotation.z] : (e[key].toArray() as Vec3));
        if (dragging) {
            this.dragStart = { key, value: read() };
            return;
        }
        const start = this.dragStart;
        this.dragStart = null;
        if (!start) return;
        const end = read();
        if (end.every((v, i) => v === start.value[i])) return;
        // put it back, then make the move as one undoable edit
        if (key === 'rotation') e.rotation.set(start.value[0], start.value[1], start.value[2]);
        else e[key].fromArray(start.value);
        this.session.history.seal();
        this.session.setTransform(e.uuid, key, end);
        this.session.history.seal();
    }

    /** The entity under a screen point: markers first, then shapes. */
    pick(x: number, y: number): ThreeEntity | null {
        if (this.camera() === this.view.camera) {
            const ndc = new Vector2((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1);
            this.raycaster.setFromCamera(ndc, this.view.camera);
            const hit = this.raycaster.intersectObjects([...this.markers.values()].filter((m) => m.visible), false)[0];
            if (hit) return this.session.entity(hit.object.userData.entity) ?? null;
        }
        return pickEntity(this.session.world, this.view, x, y, { slopPx: 6 })?.entity ?? null;
    }

    /**
     * Where something dropped at a point on the page lands: on what's under it, else on the ground
     * (y = 0) if it can be seen there, else null.
     */
    dropPoint(clientX: number, clientY: number): Vec3 | null {
        const r = this.canvas.getBoundingClientRect();
        const x = clientX - r.left;
        const y = clientY - r.top;
        if (x < 0 || y < 0 || x > r.width || y > r.height) return null;
        const hit = pickEntity(this.session.world, this.view, x, y);
        if (hit) return [hit.point.x, hit.point.y, hit.point.z];
        const ndc = new Vector2((x / r.width) * 2 - 1, -(y / r.height) * 2 + 1);
        this.raycaster.setFromCamera(ndc, this.view.camera);
        const { origin, direction } = this.raycaster.ray;
        if (Math.abs(direction.y) < 1e-6) return null;
        const t = -origin.y / direction.y;
        if (t <= 0 || t > 1000) return null;
        const p = origin.clone().addScaledVector(direction, t);
        return [p.x, 0, p.z];
    }

    /* ── framing ───────────────────────────────────────────────── */

    /** Moves the camera, smoothly, to frame an entity clear of the panels. */
    focus(uuid: string | null = this.session.selection.get(), animate = true): void {
        const e = this.session.entity(uuid);
        if (!e) return;
        const box = new Box3().setFromObject(e);
        const sphere = box.isEmpty() ? new Sphere(e.getWorldPosition(new Vector3()), 1) : box.getBoundingSphere(new Sphere());
        const from = this.view.target.clone();
        const zoomFrom = this.view.zoom;
        this.view.frameSphere(sphere.center, Math.max(0.25, sphere.radius) * 1.2, this.insets, 32, 400);
        if (!animate) return;
        this.tween = { from, to: this.view.target.clone(), zoomFrom, zoomTo: this.view.zoom, t: 0 };
        this.view.target.copy(from);
        this.view.zoom = zoomFrom;
        this.view.update();
    }

    private tweenStep(dt: number): void {
        const t = this.tween;
        if (!t) return;
        t.t = Math.min(1, t.t + dt / 0.35);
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
        const d = this.flySpeed.get() * fast * dt;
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
        let down: { x: number; y: number; button: number; alt: boolean } | null = null;
        let moved = 0;

        const onDown = (e: PointerEvent) => {
            c.focus();
            if (this.camera() !== this.view.camera) return;
            down = { x: e.offsetX, y: e.offsetY, button: e.button, alt: e.altKey };
            moved = 0;
            if (e.button === 2) {
                this.looking = true;
                this.tween = null;
            }
            if (e.button !== 0 || e.altKey) c.setPointerCapture(e.pointerId);
        };
        const onMove = (e: PointerEvent) => {
            if (!down) return;
            moved += Math.abs(e.movementX) + Math.abs(e.movementY);
            if (down.button === 2) this.view.look(e.movementX, e.movementY * (this.invertY.get() ? -1 : 1), 0.003 * this.lookSensitivity.get());
            else if (down.button === 1) this.view.pan(e.movementX, e.movementY);
            else if (down.button === 0 && down.alt) this.view.rotate(e.movementX, e.movementY);
            else return;
            this.tween = null;
        };
        const onUp = (e: PointerEvent) => {
            if (!down) return;
            const click = down.button === 0 && !down.alt && moved < 4 && !this.gizmo.dragging && this.gizmo.axis === null;
            if (click) {
                const id = this.pick(e.offsetX, e.offsetY)?.uuid ?? null;
                if (id && id === this.session.selection.get()) this.onSelectAgain?.(id);
                this.session.selection.set(id);
            }
            if (down.button === 2) {
                this.looking = false;
                this.held.clear();
            }
            down = null;
        };
        const onWheel = (e: WheelEvent) => {
            if (this.camera() !== this.view.camera) return;
            e.preventDefault();
            if (this.looking) {
                this.flySpeed.set(Math.min(200, Math.max(0.5, this.flySpeed.get() * (e.deltaY < 0 ? 1.2 : 1 / 1.2))));
                return;
            }
            this.tween = null;
            this.view.zoomAt(e.offsetX, e.offsetY, e.deltaY < 0 ? 1.12 : 1 / 1.12);
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (isTyping(e.target)) return;
            if (this.looking) {
                this.held.add(e.code);
                e.preventDefault();
            }
        };
        const onKeyUp = (e: KeyboardEvent) => this.held.delete(e.code);
        const noMenu = (e: Event) => e.preventDefault();

        c.addEventListener('pointerdown', onDown);
        c.addEventListener('pointermove', onMove);
        c.addEventListener('pointerup', onUp);
        c.addEventListener('pointercancel', onUp);
        c.addEventListener('wheel', onWheel, { passive: false });
        c.addEventListener('contextmenu', noMenu);
        addEventListener('keydown', onKeyDown);
        addEventListener('keyup', onKeyUp);
        addEventListener('blur', () => this.held.clear());
        this.off.push(() => {
            c.removeEventListener('pointerdown', onDown);
            c.removeEventListener('pointermove', onMove);
            c.removeEventListener('pointerup', onUp);
            c.removeEventListener('pointercancel', onUp);
            c.removeEventListener('wheel', onWheel);
            c.removeEventListener('contextmenu', noMenu);
            removeEventListener('keydown', onKeyDown);
            removeEventListener('keyup', onKeyUp);
        });
    }

    /** Whether the right mouse button is held (flying): editor shortcuts on letter keys wait. */
    get flying(): boolean {
        return this.looking;
    }

    dispose(): void {
        this.stop();
        for (const off of this.off) off();
        this.gizmo.detach();
        this.gizmo.dispose();
        this.colliders.dispose();
        this.renderer.dispose();
        this.canvas.remove();
    }
}
