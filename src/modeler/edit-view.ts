import {
    Box3, BufferAttribute, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial,
    MeshDepthMaterial, PerspectiveCamera, Points, Raycaster, Vector2, PointsMaterial, RGBADepthPacking, Vector3, WebGLRenderTarget,
    type Camera, type Intersection, type Material, type OrthographicCamera, type WebGLRenderer,
} from 'three';
import type { EditMesh, SelectMode } from './mesh';

const SELECTED = new Color(0xffa040);
const VERTEX = new Color(0x101114);
const EDGE = new Color(0x101114);
/** a UV seam, as Blender draws it */
const SEAM = new Color(0xe03a2a);

/** A screen rectangle, CSS px on the canvas. @category Modeler */
export interface ScreenRect {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
}

/** What the depth of the edited mesh says about one screen point. */
type Visibility = (x: number, y: number, depth: number) => boolean;

/**
 * Edit mode's view of one mesh: its vertices, edges and selected faces drawn over it, and picking
 * them on screen. The elements are drawn where the mesh shows them (skinned, morphed), in the pose
 * it has when edit mode starts.
 *
 * Elements hidden behind the mesh are neither drawn nor picked, unless X-ray is on: then the
 * elements behind show through, and a box selects them too.
 *
 * @category Modeler
 */
export class EditView {
    /** the drawing, in the viewport's overlay; follows the mesh */
    readonly group = new Group();
    private readonly points: Points;
    private readonly lines: LineSegments;
    private readonly faces: Mesh;
    /** a tool's preview (a loop cut's lines), in the mesh's space */
    private readonly preview: LineSegments;
    /** each face's normal, as a line from its middle */
    private readonly normals: LineSegments;
    private readonly display: Float32Array;
    private readonly displayAttribute: BufferAttribute;
    private readonly hide = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    private readonly depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
    private xray = false;

    constructor(readonly mesh: Mesh, readonly edit: EditMesh) {
        this.group.matrixAutoUpdate = false;
        this.group.name = 'edit';

        // where each vertex is shown: through the mesh's skin and morphs, when known
        const n = edit.vertexCount;
        this.display = new Float32Array(n * 3);
        const p = new Vector3();
        for (let v = 0; v < n; v++) {
            const src = edit.source.vertices[v]?.[0];
            if (src !== undefined && mesh.geometry.getAttribute('position')) mesh.getVertexPosition(src, p);
            else p.fromArray(edit.position(v));
            p.toArray(this.display, v * 3);
        }

        // the points and the faces draw from one array of positions; the lines have their own
        this.displayAttribute = new BufferAttribute(this.display, 3);
        const vertGeometry = new BufferGeometry();
        vertGeometry.setAttribute('position', this.displayAttribute);
        vertGeometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(n * 3), 3));
        this.points = new Points(vertGeometry, new PointsMaterial({ size: 6, sizeAttenuation: false, vertexColors: true }));

        const e = edit.edgeCount;
        const linePos = new Float32Array(e * 6);
        edit.edgeVerts.forEach(([a, b], i) => {
            linePos.set(this.display.subarray(a * 3, a * 3 + 3), i * 6);
            linePos.set(this.display.subarray(b * 3, b * 3 + 3), i * 6 + 3);
        });
        const lineGeometry = new BufferGeometry();
        lineGeometry.setAttribute('position', new BufferAttribute(linePos, 3));
        lineGeometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(e * 6), 3));
        this.lines = new LineSegments(lineGeometry, new LineBasicMaterial({ vertexColors: true }));

        const faceGeometry = new BufferGeometry();
        faceGeometry.setAttribute('position', this.displayAttribute);
        this.faces = new Mesh(faceGeometry, new MeshBasicMaterial({ color: SELECTED, transparent: true, opacity: 0.28, depthWrite: false, side: DoubleSide }));

        this.preview = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0xffe060, depthTest: false }));
        this.preview.visible = false;
        this.preview.renderOrder = 1;
        this.normals = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0x40d0e0 }));
        this.normals.visible = false;
        for (const o of [this.faces, this.lines, this.points, this.preview, this.normals]) {
            o.matrixAutoUpdate = false;
            o.frustumCulled = false;
            this.group.add(o);
        }
        this.refresh();
    }

    /**
     * Shows these vertices where the mesh has them now, after they moved (the mesh's geometry
     * written, through {@link EditMesh.source}).
     */
    updatePositions(verts: Iterable<number>): void {
        const { edit, mesh } = this;
        const p = new Vector3();
        const lines = this.lines.geometry.getAttribute('position') as BufferAttribute;
        const edges = new Set<number>();
        for (const v of verts) {
            const src = edit.source.vertices[v]?.[0];
            if (src !== undefined) mesh.getVertexPosition(src, p);
            else p.fromArray(edit.position(v));
            p.toArray(this.display, v * 3);
            for (const e of edit.vertEdges[v]) edges.add(e);
        }
        for (const e of edges) {
            const [a, b] = edit.edgeVerts[e];
            lines.array.set(this.display.subarray(a * 3, a * 3 + 3), e * 6);
            lines.array.set(this.display.subarray(b * 3, b * 3 + 3), e * 6 + 3);
        }
        this.displayAttribute.needsUpdate = true;
        lines.needsUpdate = true;
        if (this.normals.visible) this.drawNormals();
    }

    /** Draws the selection as the edit mesh has it now (call after changing it). */
    refresh(): void {
        const { edit } = this;
        this.points.visible = edit.mode === 'vertex';
        const vc = this.points.geometry.getAttribute('color') as Float32BufferAttribute;
        for (let v = 0; v < edit.vertexCount; v++) (edit.selectedVerts.has(v) ? SELECTED : VERTEX).toArray(vc.array, v * 3);
        vc.needsUpdate = true;

        const lc = this.lines.geometry.getAttribute('color') as Float32BufferAttribute;
        for (let e = 0; e < edit.edgeCount; e++) {
            const c = edit.selectedEdges.has(e) ? SELECTED : edit.seams.has(e) ? SEAM : EDGE;
            c.toArray(lc.array, e * 6);
            c.toArray(lc.array, e * 6 + 3);
        }
        lc.needsUpdate = true;

        const index: number[] = [];
        for (const f of edit.selectedFaces) {
            const verts = edit.faceVerts(f);
            for (let i = 1; i + 1 < verts.length; i++) index.push(verts[0], verts[i], verts[i + 1]);
        }
        this.faces.geometry.setIndex(index);
    }

    /** Shows each face's normal (which way it faces), as a short line from its middle. */
    showNormals(on: boolean): void {
        this.normals.visible = on;
        if (on) this.drawNormals();
    }

    private drawNormals(): void {
        const { edit } = this;
        const box = new Box3();
        const p = new Vector3();
        for (let v = 0; v < edit.vertexCount; v++) box.expandByPoint(p.fromArray(this.display, v * 3));
        const size = box.isEmpty() ? 1 : box.getSize(p).length();
        const length = Math.max(1e-4, size * 0.025);
        const out = new Float32Array(edit.faceCount * 6);
        for (let f = 0; f < edit.faceCount; f++) {
            const verts = edit.faceVerts(f);
            const c = [0, 0, 0];
            for (const v of verts) for (let k = 0; k < 3; k++) c[k] += this.display[v * 3 + k] / verts.length;
            const n = edit.faceNormal(f);
            for (let k = 0; k < 3; k++) { out[f * 6 + k] = c[k]; out[f * 6 + 3 + k] = c[k] + n[k] * length; }
        }
        this.normals.geometry.setAttribute('position', new BufferAttribute(out, 3));
    }

    /** Shows a tool's preview: line segments (x, y, z pairs, in the mesh's space), or none. */
    setPreview(segments: ArrayLike<number> | null): void {
        this.preview.visible = !!segments?.length;
        this.preview.geometry.setAttribute('position', new BufferAttribute(new Float32Array(segments ?? []), 3));
    }

    /** X-ray: elements behind the mesh show through, and are picked. */
    setXray(on: boolean): void {
        this.xray = on;
        for (const o of [this.points, this.lines, this.faces]) (o.material as Material).depthTest = !on;
    }

    /**
     * Draws the elements over the mesh: the mesh's depth, pushed back a little so its own edges
     * aren't hidden in it, then the elements. Call after the scene is drawn, with the scene's
     * depth cleared.
     */
    draw(renderer: WebGLRenderer, camera: Camera): void {
        this.group.matrix.copy(this.mesh.matrixWorld);
        this.group.matrixWorld.copy(this.mesh.matrixWorld);
        for (const o of this.group.children) o.matrixWorld.copy(this.mesh.matrixWorld);
        if (!this.xray) this.drawMesh(renderer, camera, this.hide);
        renderer.render(this.group, camera);
    }

    /** The world box around the selected elements' vertices (empty when none are). */
    selectionBox(): Box3 {
        const box = new Box3();
        const p = new Vector3();
        for (const v of this.edit.selectedVerts) box.expandByPoint(p.fromArray(this.display, v * 3).applyMatrix4(this.mesh.matrixWorld));
        return box;
    }

    /* ── picking ───────────────────────────────────────────────── */

    /**
     * The element of the edit mesh's mode nearest a screen point (CSS px), within a few pixels
     * (a face: under it), or null.
     */
    pick(x: number, y: number, renderer: WebGLRenderer, camera: PerspectiveCamera | OrthographicCamera, width: number, height: number, mode: SelectMode = this.edit.mode): number | null {
        const screen = this.project(camera, width, height);
        const visible = this.visibility(renderer, camera, width, height);
        if (mode === 'vertex') {
            let best: number | null = null;
            let bestD = 12 * 12;
            for (let v = 0; v < this.edit.vertexCount; v++) {
                const sx = screen[v * 3], sy = screen[v * 3 + 1], sz = screen[v * 3 + 2];
                const d = (sx - x) ** 2 + (sy - y) ** 2;
                if (d < bestD && sz >= -1 && sz <= 1 && visible(sx, sy, sz)) [best, bestD] = [v, d];
            }
            return best;
        }
        if (mode === 'edge') {
            let best: number | null = null;
            let bestD = 10;
            this.edit.edgeVerts.forEach(([a, b], e) => {
                const ax = screen[a * 3], ay = screen[a * 3 + 1], bx = screen[b * 3], by = screen[b * 3 + 1];
                const d = segmentDistance(x, y, ax, ay, bx, by);
                if (d >= bestD) return;
                // seen where it's nearest the pointer
                const t = segmentT(x, y, ax, ay, bx, by);
                const z = screen[a * 3 + 2] + (screen[b * 3 + 2] - screen[a * 3 + 2]) * t;
                if (z < -1 || z > 1 || !visible(ax + (bx - ax) * t, ay + (by - ay) * t, z)) return;
                [best, bestD] = [e, d];
            });
            return best;
        }
        return this.pickFace(x, y, camera, width, height);
    }

    /** The elements of a mode inside a screen rectangle (CSS px): seen ones, or all with X-ray. */
    inRect(rect: ScreenRect, renderer: WebGLRenderer, camera: PerspectiveCamera | OrthographicCamera, width: number, height: number, mode: SelectMode = this.edit.mode): number[] {
        const screen = this.project(camera, width, height);
        const visible = this.visibility(renderer, camera, width, height);
        const x0 = Math.min(rect.x0, rect.x1), x1 = Math.max(rect.x0, rect.x1);
        const y0 = Math.min(rect.y0, rect.y1), y1 = Math.max(rect.y0, rect.y1);
        const inside = (v: number) => {
            const sx = screen[v * 3], sy = screen[v * 3 + 1], sz = screen[v * 3 + 2];
            return sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1 && sz >= -1 && sz <= 1;
        };
        const seen = new Map<number, boolean>();
        const shown = (v: number) => {
            let s = seen.get(v);
            if (s === undefined) seen.set(v, (s = inside(v) && visible(screen[v * 3], screen[v * 3 + 1], screen[v * 3 + 2])));
            return s;
        };
        const out: number[] = [];
        if (mode === 'vertex') {
            for (let v = 0; v < this.edit.vertexCount; v++) if (shown(v)) out.push(v);
        } else if (mode === 'edge') {
            this.edit.edgeVerts.forEach(([a, b], e) => shown(a) && shown(b) && out.push(e));
        } else {
            // a face by its middle, as Blender does
            const m = this.mesh.matrixWorld;
            const c = new Vector3();
            for (let f = 0; f < this.edit.faceCount; f++) {
                const verts = this.edit.faceVerts(f);
                c.set(0, 0, 0);
                for (const v of verts) c.x += this.display[v * 3], c.y += this.display[v * 3 + 1], c.z += this.display[v * 3 + 2];
                c.divideScalar(verts.length).applyMatrix4(m).project(camera);
                const sx = (c.x + 1) / 2 * width, sy = (1 - c.y) / 2 * height;
                if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1 && c.z >= -1 && c.z <= 1 && visible(sx, sy, c.z)) out.push(f);
            }
        }
        return out;
    }

    /** where each vertex is on screen: x, y (CSS px) and depth (NDC, -1 near to 1 far) */
    private project(camera: Camera, width: number, height: number): Float32Array {
        const out = new Float32Array(this.display.length);
        const p = new Vector3();
        const m = this.mesh.matrixWorld;
        for (let i = 0; i < out.length; i += 3) {
            p.fromArray(this.display, i).applyMatrix4(m).project(camera);
            out[i] = (p.x + 1) / 2 * width;
            out[i + 1] = (1 - p.y) / 2 * height;
            out[i + 2] = p.z;
        }
        return out;
    }

    /**
     * Reads the depth of the mesh, as drawn, for testing whether a point on it is seen. With X-ray,
     * every point is.
     */
    private visibility(renderer: WebGLRenderer, camera: PerspectiveCamera | OrthographicCamera, width: number, height: number): Visibility {
        if (this.xray) return () => true;
        const w = Math.max(1, Math.round(width));
        const h = Math.max(1, Math.round(height));
        const target = new WebGLRenderTarget(w, h);
        const pixels = new Uint8Array(w * h * 4);
        const before = renderer.getRenderTarget();
        const clear = renderer.getClearColor(new Color());
        const alpha = renderer.getClearAlpha();
        renderer.setRenderTarget(target);
        renderer.setClearColor(0xffffff, 1);
        renderer.clear();
        this.drawMesh(renderer, camera, this.depth);
        renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
        renderer.setRenderTarget(before);
        renderer.setClearColor(clear, alpha);
        target.dispose();

        const near = camera.near, far = camera.far;
        const perspective = (camera as PerspectiveCamera).isPerspectiveCamera;
        // the distance in front of the camera of a depth (0 near to 1 far)
        const distance = (d: number) => (perspective ? (near * far) / (far - d * (far - near)) : near + d * (far - near));
        const at = (px: number, py: number) => {
            const i = ((h - 1 - py) * w + px) * 4;
            return pixels[i] / 256 + pixels[i + 1] / 65536 + pixels[i + 2] / 16777216 + pixels[i + 3] / 4278190080;
        };
        return (x, y, z) => {
            const cx = Math.round(x), cy = Math.round(y);
            // the furthest of the pixels around it: points on the mesh's outline count as seen
            let surface = 0;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                const px = cx + dx, py = cy + dy;
                surface = Math.max(surface, px < 0 || py < 0 || px >= w || py >= h ? 1 : at(px, py));
            }
            if (surface >= 0.999999) return true;
            const mine = distance((z + 1) / 2);
            const theirs = distance(surface);
            return mine <= theirs + Math.max(theirs * 0.002, near * 2);
        };
    }

    /** the face under a screen point, by a ray at the mesh */
    private pickFace(x: number, y: number, camera: Camera, width: number, height: number): number | null {
        const triangleFace = this.edit.source.triangleFace;
        const raycaster = new Raycaster();
        raycaster.setFromCamera(new Vector2((x / width) * 2 - 1, -(y / height) * 2 + 1), camera);
        const hits: Intersection[] = [];
        this.mesh.raycast(raycaster, hits);
        hits.sort((a, b) => a.distance - b.distance);
        for (const hit of hits) {
            const f = hit.faceIndex == null ? -1 : triangleFace[hit.faceIndex] ?? -1;
            if (f >= 0) return f;
        }
        return null;
    }

    /** draws only the mesh, in one material */
    private drawMesh(renderer: WebGLRenderer, camera: Camera, material: Material): void {
        const mesh = this.mesh;
        const prev = mesh.material;
        mesh.material = Array.isArray(prev) ? prev.map(() => material) : material;
        const children = mesh.children.map((c) => [c, c.visible] as const);
        for (const [c] of children) c.visible = false;
        try {
            renderer.render(mesh, camera);
        } finally {
            mesh.material = prev;
            for (const [c, v] of children) c.visible = v;
        }
    }

    dispose(): void {
        this.group.removeFromParent();
        for (const o of [this.points, this.lines, this.faces, this.preview, this.normals]) {
            o.geometry.dispose();
            (o.material as Material).dispose();
        }
        this.hide.dispose();
        this.depth.dispose();
    }
}

function segmentT(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
    const dx = bx - ax, dy = by - ay;
    const len = dx * dx + dy * dy;
    return len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
}

function segmentDistance(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
    const t = segmentT(x, y, ax, ay, bx, by);
    return Math.hypot(ax + (bx - ax) * t - x, ay + (by - ay) * t - y);
}
