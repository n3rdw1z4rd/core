// UVs for the edit mesh: islands, unwrapping (least squares conformal maps, cut along seams),
// projections (smart, cube, from the view) and packing islands into the 0–1 square.
import type { Matrix4 } from 'three';
import type { EditMesh } from './mesh';

type V3 = [number, number, number];
type UV = [number, number];

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]); return l ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

/** What an unwrap or projection did, for the status bar. */
export interface UVResult {
    faces: number;
    islands: number;
    /** islands that were closed (no seam or open edge to cut them along), projected instead */
    closed: number;
    /** islands with pins, left where the pins hold them (not packed) */
    pinned?: number;
}

/** A face's area (Newell's normal, halved). */
function faceArea(edit: EditMesh, f: number): number {
    const verts = edit.faceVerts(f);
    const p = edit.positions;
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < verts.length; i++) {
        const a = verts[i] * 3, b = verts[(i + 1) % verts.length] * 3;
        x += (p[a + 1] - p[b + 1]) * (p[a + 2] + p[b + 2]);
        y += (p[a + 2] - p[b + 2]) * (p[a] + p[b]);
        z += (p[a] - p[b]) * (p[a + 1] + p[b + 1]);
    }
    return Math.hypot(x, y, z) / 2;
}

/** the loop after this one, around its face */
function nextLoop(edit: EditMesh, l: number): number {
    const loops = edit.faceLoops[edit.loopFace[l]];
    return loops[(loops.indexOf(l) + 1) % loops.length];
}

/** Groups faces that touch across an edge `joins` allows. */
export function faceIslands(edit: EditMesh, faces: Iterable<number>, joins: (e: number, a: number, b: number) => boolean): number[][] {
    const set = new Set(faces);
    const seen = new Set<number>();
    const out: number[][] = [];
    for (const start of set) {
        if (seen.has(start)) continue;
        seen.add(start);
        const island = [start];
        for (let i = 0; i < island.length; i++) {
            const f = island[i];
            for (const e of edit.faceEdges(f)) {
                for (const g of edit.edgeFaces(e)) {
                    if (g === f || seen.has(g) || !set.has(g) || !joins(e, f, g)) continue;
                    seen.add(g);
                    island.push(g);
                }
            }
        }
        out.push(island);
    }
    return out;
}

/** the loop of face `f` at vertex `v` */
const loopAt = (edit: EditMesh, f: number, v: number) => edit.faceLoops[f].find((l) => edit.loopVert[l] === v);

/** Whether two faces' UVs are joined across an edge: the same at both its ends. */
function uvJoined(edit: EditMesh, o: number, e: number, a: number, b: number): boolean {
    for (const v of edit.edgeVerts[e]) {
        const la = loopAt(edit, a, v), lb = loopAt(edit, b, v);
        if (la === undefined || lb === undefined) return false;
        const da = edit.loopData[la], db = edit.loopData[lb];
        if (Math.abs(da[o] - db[o]) > 1e-6 || Math.abs(da[o + 1] - db[o + 1]) > 1e-6) return false;
    }
    return true;
}

/** The islands of the faces' UVs as they are now: faces whose UVs join across an edge. */
export function uvIslands(edit: EditMesh, faces: Iterable<number>): number[][] {
    const o = edit.ensureUVs();
    return faceIslands(edit, faces, (e, a, b) => uvJoined(edit, o, e, a, b));
}

/**
 * The points of an island's UV map: its loops joined where they meet across an edge it doesn't
 * cut (a vertex on a seam inside the island is two points, one each side). Returns each loop's
 * point, and how many points there are.
 */
function islandPoints(edit: EditMesh, faces: number[], cut: (e: number) => boolean): { point: Map<number, number>; count: number; boundary: number } {
    const inside = new Set(faces);
    const parent = new Map<number, number>();
    const find = (l: number): number => {
        let r = l;
        while (parent.get(r)! !== r) r = parent.get(r)!;
        while (parent.get(l)! !== r) { const n = parent.get(l)!; parent.set(l, r); l = n; }
        return r;
    };
    for (const f of faces) for (const l of edit.faceLoops[f]) parent.set(l, l);
    let boundary = 0;
    const edges = new Set<number>();
    for (const f of faces) for (const e of edit.faceEdges(f)) edges.add(e);
    for (const e of edges) {
        const loops = edit.edgeLoops[e].filter((l) => inside.has(edit.loopFace[l]));
        if (loops.length < 2 || cut(e)) { boundary++; continue; }
        // the corners at each end of the edge, one per face, are one point
        for (const v of edit.edgeVerts[e]) {
            const at = loops.map((l) => (edit.loopVert[l] === v ? l : nextLoop(edit, l)));
            for (let i = 1; i < at.length; i++) parent.set(find(at[i]), find(at[0]));
        }
    }
    const point = new Map<number, number>();
    const ids = new Map<number, number>();
    for (const l of parent.keys()) {
        const r = find(l);
        if (!ids.has(r)) ids.set(r, ids.size);
        point.set(l, ids.get(r)!);
    }
    return { point, count: ids.size, boundary };
}

/** Two axes across a direction (u, v, with u × v along it). */
function axesAcross(n: V3): [V3, V3] {
    const up: V3 = Math.abs(n[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1];
    // a view along n from outside: v up, u to the right
    const u = norm(cross(up, n));
    const v = cross(n, u);
    return [u, v];
}

/** Sets each loop of the faces from a projection of its vertex's position. */
function projectLoops(edit: EditMesh, faces: number[], to: (p: V3) => UV): void {
    const o = edit.ensureUVs();
    for (const f of faces) {
        for (const l of edit.faceLoops[f]) {
            const [u, v] = to(edit.position(edit.loopVert[l]));
            edit.loopData[l][o] = u;
            edit.loopData[l][o + 1] = v;
        }
    }
}

/** Projects faces flat along a direction, as seen from outside. */
function projectAlong(edit: EditMesh, faces: number[], n: V3): void {
    const [u, v] = axesAcross(n);
    projectLoops(edit, faces, (p) => [dot(p, u), dot(p, v)]);
}

/** an island's area-weighted normal */
function averageNormal(edit: EditMesh, faces: number[]): V3 {
    const s: V3 = [0, 0, 0];
    for (const f of faces) {
        const n = edit.faceNormal(f);
        const a = faceArea(edit, f);
        for (let k = 0; k < 3; k++) s[k] += n[k] * a;
    }
    const n = norm(s);
    return n[0] || n[1] || n[2] ? n : [0, 0, 1];
}

/**
 * Flattens one island with least squares conformal maps (Lévy et al. 2002): the map that keeps
 * angles as well as it can, two points pinned. Solved by conjugate gradients on the normal
 * equations, from a flat projection.
 */
function lscm(edit: EditMesh, faces: number[], cut: (e: number) => boolean): 'pinned' | boolean {
    const { point, count, boundary } = islandPoints(edit, faces, cut);
    const o = edit.ensureUVs();
    // points pinned in the UV view stay where they are (two or more: the map is fitted to them)
    const pinned = new Map<number, UV>();
    for (const [l, i] of point) if (edit.uvPinned.has(l)) pinned.set(i, [edit.loopData[l][o], edit.loopData[l][o + 1]]);
    if (!boundary && pinned.size < 2) return false;
    // start from a flat projection along the island's normal
    const [au, av] = axesAcross(averageNormal(edit, faces));
    const start = new Float64Array(count * 2);
    for (const [l, i] of point) {
        const p = edit.position(edit.loopVert[l]);
        start[i * 2] = dot(p, au);
        start[i * 2 + 1] = dot(p, av);
    }
    if (count < 3) return false;
    // pins: the two points furthest apart along the projection's longer side
    const ext = (k: number) => {
        let lo = 0, hi = 0;
        for (let i = 0; i < count; i++) {
            if (start[i * 2 + k] < start[lo * 2 + k]) lo = i;
            if (start[i * 2 + k] > start[hi * 2 + k]) hi = i;
        }
        return [lo, hi, start[hi * 2 + k] - start[lo * 2 + k]] as const;
    };
    const [xl, xh, xs] = ext(0), [yl, yh, ys] = ext(1);
    let [p0, p1] = xs >= ys ? [xl, xh] : [yl, yh];
    if (p0 === p1) p1 = (p0 + 1) % count;
    const fitted = pinned.size >= 2;
    const pins = fitted ? new Set(pinned.keys()) : new Set([p0, p1]);
    if (fitted) for (const [i, [u, v]] of pinned) { start[i * 2] = u; start[i * 2 + 1] = v; }

    // the rows: two per triangle (real and imaginary parts), over the free points' u and v
    const col = new Int32Array(count * 2).fill(-1);
    let free = 0;
    for (let i = 0; i < count; i++) {
        if (pins.has(i)) continue;
        col[i * 2] = free++;
        col[i * 2 + 1] = free++;
    }
    const rows: { cols: number[]; vals: number[]; rhs: number }[] = [];
    for (const f of faces) {
        const loops = edit.faceLoops[f];
        for (let t = 1; t + 1 < loops.length; t++) {
            const tri = [loops[0], loops[t], loops[t + 1]];
            const [q0, q1, q2] = tri.map((l) => edit.position(edit.loopVert[l]));
            const e1 = sub(q1, q0), e2 = sub(q2, q0);
            const n = cross(e1, e2);
            const area2 = Math.hypot(n[0], n[1], n[2]);
            const len = Math.hypot(e1[0], e1[1], e1[2]);
            if (area2 < 1e-14 || len < 1e-12) continue;
            const x: V3 = [e1[0] / len, e1[1] / len, e1[2] / len];
            const y = norm(cross(n, x));
            const z = [[0, 0], [len, 0], [dot(e2, x), dot(e2, y)]];
            const w = 1 / Math.sqrt(area2);
            // W_j = z_k − z_i, around the triangle
            const W = [0, 1, 2].map((j) => {
                const a = z[(j + 2) % 3], b = z[(j + 1) % 3];
                return [(a[0] - b[0]) * w, (a[1] - b[1]) * w];
            });
            const ids = tri.map((l) => point.get(l)!);
            const re = { cols: [] as number[], vals: [] as number[], rhs: 0 };
            const im = { cols: [] as number[], vals: [] as number[], rhs: 0 };
            const put = (row: typeof re, c: number, val: number) => {
                const at = col[c];
                if (at >= 0) { row.cols.push(at); row.vals.push(val); } else row.rhs -= val * start[c];
            };
            ids.forEach((id, j) => {
                const [wr, wi] = W[j];
                // (wr + i·wi)(u + i·v) = (wr·u − wi·v) + i(wi·u + wr·v)
                put(re, id * 2, wr); put(re, id * 2 + 1, -wi);
                put(im, id * 2, wi); put(im, id * 2 + 1, wr);
            });
            rows.push(re, im);
        }
    }
    // A x = b, by conjugate gradients on AᵀA x = Aᵀb, with a Jacobi preconditioner
    const x = new Float64Array(free);
    for (let i = 0; i < count; i++) if (col[i * 2] >= 0) { x[col[i * 2]] = start[i * 2]; x[col[i * 2 + 1]] = start[i * 2 + 1]; }
    const mul = (v: Float64Array, out: Float64Array) => {
        out.fill(0);
        for (const r of rows) {
            let s = 0;
            for (let k = 0; k < r.cols.length; k++) s += r.vals[k] * v[r.cols[k]];
            for (let k = 0; k < r.cols.length; k++) out[r.cols[k]] += r.vals[k] * s;
        }
    };
    const b = new Float64Array(free);
    const diag = new Float64Array(free);
    for (const r of rows) for (let k = 0; k < r.cols.length; k++) { b[r.cols[k]] += r.vals[k] * r.rhs; diag[r.cols[k]] += r.vals[k] * r.vals[k]; }
    const ax = new Float64Array(free);
    mul(x, ax);
    const res = new Float64Array(free), z = new Float64Array(free), p = new Float64Array(free), ap = new Float64Array(free);
    let bb = 0;
    for (let i = 0; i < free; i++) { res[i] = b[i] - ax[i]; z[i] = diag[i] ? res[i] / diag[i] : res[i]; p[i] = z[i]; bb += b[i] * b[i]; }
    let rz = 0;
    for (let i = 0; i < free; i++) rz += res[i] * z[i];
    const tol = 1e-20 * Math.max(bb, 1e-30);
    for (let it = 0, max = Math.min(20000, Math.max(200, free * 2)); it < max; it++) {
        let rr = 0;
        for (let i = 0; i < free; i++) rr += res[i] * res[i];
        if (rr <= tol) break;
        mul(p, ap);
        let pap = 0;
        for (let i = 0; i < free; i++) pap += p[i] * ap[i];
        if (!(pap > 0)) break;
        const alpha = rz / pap;
        let rz2 = 0;
        for (let i = 0; i < free; i++) {
            x[i] += alpha * p[i];
            res[i] -= alpha * ap[i];
            z[i] = diag[i] ? res[i] / diag[i] : res[i];
            rz2 += res[i] * z[i];
        }
        const beta = rz2 / rz;
        rz = rz2;
        for (let i = 0; i < free; i++) p[i] = z[i] + beta * p[i];
    }
    const uv = new Float64Array(start);
    for (let i = 0; i < count; i++) if (col[i * 2] >= 0) { uv[i * 2] = x[col[i * 2]]; uv[i * 2 + 1] = x[col[i * 2 + 1]]; }
    if (!uv.every(Number.isFinite)) return false;
    if (fitted) {
        for (const [l, i] of point) { edit.loopData[l][o] = uv[i * 2]; edit.loopData[l][o + 1] = uv[i * 2 + 1]; }
        return 'pinned';
    }
    // facing the right way (the map may come out mirrored), at the island's size
    let signed = 0, area3 = 0;
    for (const f of faces) {
        const ids = edit.faceLoops[f].map((l) => point.get(l)!);
        for (let t = 1; t + 1 < ids.length; t++) {
            const [a, b2, c] = [ids[0], ids[t], ids[t + 1]];
            signed += ((uv[b2 * 2] - uv[a * 2]) * (uv[c * 2 + 1] - uv[a * 2 + 1]) - (uv[c * 2] - uv[a * 2]) * (uv[b2 * 2 + 1] - uv[a * 2 + 1])) / 2;
        }
        area3 += faceArea(edit, f);
    }
    if (Math.abs(signed) < 1e-14) return false;
    const flip = signed < 0 ? -1 : 1;
    const scale = Math.sqrt(area3 / Math.abs(signed));
    // one pin: the island is moved so that point stays where it was
    const [pin] = pinned;
    const [du, dv] = pin ? [pin[1][0] - uv[pin[0] * 2] * flip * scale, pin[1][1] - uv[pin[0] * 2 + 1] * scale] : [0, 0];
    for (const [l, i] of point) {
        edit.loopData[l][o] = uv[i * 2] * flip * scale + du;
        edit.loopData[l][o + 1] = uv[i * 2 + 1] * scale + dv;
    }
    return pin ? 'pinned' : true;
}

/** The faces to work on: the selected ones, or a reason there are none. */
function selectedFaces(edit: EditMesh): number[] | string {
    const faces = [...edit.selectedFaces];
    return faces.length ? faces : 'Select faces to unwrap';
}

/**
 * Unwraps the selected faces (Blender's Unwrap): each island, cut along seams and the
 * selection's edge, flattened with angles kept, then the islands packed into the 0–1 square.
 * Closed islands (nothing to cut them along) are projected flat instead.
 */
export function unwrap(edit: EditMesh, margin = 0.02): UVResult | string {
    const faces = selectedFaces(edit);
    if (typeof faces === 'string') return faces;
    const cut = (e: number) => edit.seams.has(e);
    const islands = faceIslands(edit, faces, (e) => !cut(e));
    let closed = 0;
    const packed: number[][] = [];
    let pinned = 0;
    for (const island of islands) {
        const done = lscm(edit, island, cut);
        // islands with pins stay where the pins hold them
        if (done === 'pinned') { pinned++; continue; }
        if (done) { packed.push(island); continue; }
        closed++;
        const [dirs, best] = smartDirections(edit, island, 66);
        packed.push(...projectIslands(edit, island, dirs, best));
    }
    pack(edit, packed, margin);
    return { faces: faces.length, islands: packed.length + pinned, closed, pinned };
}

/**
 * Projects faces along the directions they face (Blender's Smart UV Project): faces within
 * `angle` degrees of a direction share it, each set of them that touches is an island, and the
 * islands are packed.
 */
export function smartProject(edit: EditMesh, angle = 66, margin = 0.02): UVResult | string {
    const faces = selectedFaces(edit);
    if (typeof faces === 'string') return faces;
    const [dirs, best] = smartDirections(edit, faces, angle);
    return projectBy(edit, faces, dirs, best, margin);
}

/** the directions faces mostly face, each `angle` degrees from the others at least, and which is nearest a normal */
function smartDirections(edit: EditMesh, faces: number[], angle: number): [V3[], (n: V3) => number] {
    const normals = new Map(faces.map((f) => [f, edit.faceNormal(f)]));
    const areas = new Map(faces.map((f) => [f, faceArea(edit, f)]));
    // directions: the largest faces' normals, each one not near another
    const limit = Math.cos((angle * Math.PI) / 180);
    let dirs: V3[] = [];
    for (const f of [...faces].sort((a, b) => areas.get(b)! - areas.get(a)!)) {
        const n = normals.get(f)!;
        if (!n[0] && !n[1] && !n[2]) continue;
        if (!dirs.some((d) => dot(d, n) >= limit)) dirs.push(n);
    }
    if (!dirs.length) dirs = [[0, 0, 1]];
    // each face to the direction nearest it, and each direction to the average of its faces
    const best = (n: V3) => { let k = 0; for (let i = 1; i < dirs.length; i++) if (dot(dirs[i], n) > dot(dirs[k], n)) k = i; return k; };
    for (let round = 0; round < 2; round++) {
        const sums = dirs.map((): V3 => [0, 0, 0]);
        for (const f of faces) { const n = normals.get(f)!; const s = sums[best(n)]; for (let k = 0; k < 3; k++) s[k] += n[k] * areas.get(f)!; }
        dirs = dirs.map((d, i) => { const n = norm(sums[i]); return n[0] || n[1] || n[2] ? n : d; });
    }
    return [dirs, best];
}

/** Projects faces along the six sides of a cube, each face to the side it faces most, then packs. */
export function cubeProject(edit: EditMesh, margin = 0.02): UVResult | string {
    const faces = selectedFaces(edit);
    if (typeof faces === 'string') return faces;
    const dirs: V3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    const best = (n: V3) => { let k = 0; for (let i = 1; i < 6; i++) if (dot(dirs[i], n) > dot(dirs[k], n)) k = i; return k; };
    return projectBy(edit, faces, dirs, best, margin);
}

function projectBy(edit: EditMesh, faces: number[], dirs: V3[], best: (n: V3) => number, margin: number): UVResult {
    const islands = projectIslands(edit, faces, dirs, best);
    pack(edit, islands, margin);
    return { faces: faces.length, islands: islands.length, closed: 0 };
}

/** Projects each face along its nearest direction; faces that touch and share one are an island. */
function projectIslands(edit: EditMesh, faces: number[], dirs: V3[], best: (n: V3) => number): number[][] {
    const side = new Map(faces.map((f) => [f, best(edit.faceNormal(f))]));
    const islands = faceIslands(edit, faces, (e, a, b) => side.get(a) === side.get(b) && !edit.seams.has(e));
    for (const island of islands) projectAlong(edit, island, dirs[side.get(island[0])!]);
    return islands;
}

/**
 * Projects the selected faces as the view sees them (Blender's Project from View, fitted to the
 * square): `toClip` takes the mesh's positions to the camera's clip space; `aspect` is the
 * view's width over its height.
 */
export function projectFromView(edit: EditMesh, toClip: Matrix4, aspect: number): UVResult | string {
    const faces = selectedFaces(edit);
    if (typeof faces === 'string') return faces;
    const e = toClip.elements;
    projectLoops(edit, faces, ([x, y, z]) => {
        const w = e[3] * x + e[7] * y + e[11] * z + e[15] || 1;
        return [((e[0] * x + e[4] * y + e[8] * z + e[12]) / w) * aspect, (e[1] * x + e[5] * y + e[9] * z + e[13]) / w];
    });
    fit(edit, faces);
    return { faces: faces.length, islands: uvIslands(edit, faces).length, closed: 0 };
}

/** Scales and moves the faces' UVs, as one, to fill the 0–1 square (keeping their shape). */
function fit(edit: EditMesh, faces: number[]): void {
    const o = edit.ensureUVs();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const f of faces) for (const l of edit.faceLoops[f]) {
        const d = edit.loopData[l];
        x0 = Math.min(x0, d[o]); x1 = Math.max(x1, d[o]); y0 = Math.min(y0, d[o + 1]); y1 = Math.max(y1, d[o + 1]);
    }
    const s = Math.max(x1 - x0, y1 - y0) || 1;
    for (const f of faces) for (const l of edit.faceLoops[f]) {
        const d = edit.loopData[l];
        d[o] = (d[o] - x0) / s;
        d[o + 1] = (d[o + 1] - y0) / s;
    }
}

/** Packs the selected faces' UV islands, as they are, into the 0–1 square. */
export function packIslands(edit: EditMesh, margin = 0.02): UVResult | string {
    const faces = selectedFaces(edit);
    if (typeof faces === 'string') return faces === 'Select faces to unwrap' ? 'Select faces to pack' : faces;
    const islands = uvIslands(edit, faces);
    pack(edit, islands, margin);
    return { faces: faces.length, islands: islands.length, closed: 0 };
}

/** a convex hull (Andrew's monotone chain) */
function hull(points: UV[]): UV[] {
    const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const turn = (o: UV, a: UV, b: UV) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower: UV[] = [], upper: UV[] = [];
    for (const q of p) { while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
    for (const q of p.reverse()) { while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * Packs islands into the 0–1 square: each turned to its smallest box (lying wide), then put in
 * rows, tallest first, at the width that leaves the smallest square; all scaled together, so
 * they keep their sizes to one another, with `margin` between them.
 */
export function pack(edit: EditMesh, islands: number[][], margin = 0.02): void {
    if (!islands.length) return;
    const o = edit.ensureUVs();
    const boxes = islands.map((faces) => {
        const loops = faces.flatMap((f) => edit.faceLoops[f]);
        const pts = loops.map((l): UV => [edit.loopData[l][o], edit.loopData[l][o + 1]]);
        // the turn with the smallest box, from the hull's edges
        const h = hull(pts);
        let angle = 0, area = Infinity;
        for (let i = 0; i < h.length; i++) {
            const [a, b] = [h[i], h[(i + 1) % h.length]];
            const t = -Math.atan2(b[1] - a[1], b[0] - a[0]);
            const [c, s] = [Math.cos(t), Math.sin(t)];
            let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
            for (const [x, y] of h) { const u = x * c - y * s, v = x * s + y * c; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
            if ((x1 - x0) * (y1 - y0) < area - 1e-12) { area = (x1 - x0) * (y1 - y0); angle = t; }
        }
        let [c, s] = [Math.cos(angle), Math.sin(angle)];
        const turned = (pt: UV): UV => [pt[0] * c - pt[1] * s, pt[0] * s + pt[1] * c];
        let r = pts.map(turned);
        let x0 = Math.min(...r.map((q) => q[0])), x1 = Math.max(...r.map((q) => q[0]));
        let y0 = Math.min(...r.map((q) => q[1])), y1 = Math.max(...r.map((q) => q[1]));
        if (y1 - y0 > x1 - x0) {
            // lying wide: a quarter turn more
            angle += Math.PI / 2;
            [c, s] = [Math.cos(angle), Math.sin(angle)];
            r = pts.map(turned);
            x0 = Math.min(...r.map((q) => q[0])); x1 = Math.max(...r.map((q) => q[0]));
            y0 = Math.min(...r.map((q) => q[1])); y1 = Math.max(...r.map((q) => q[1]));
        }
        return { loops, r, x0, y0, w: x1 - x0, h: y1 - y0, x: 0, y: 0 };
    });
    const order = [...boxes].sort((a, b) => b.h - a.h || b.w - a.w);
    const shelves = (width: number, gap: number) => {
        let x = 0, y = 0, row = 0, used = 0;
        for (const b of order) {
            if (x > 0 && x + b.w + gap > width) { y += row; x = 0; row = 0; }
            b.x = x + gap / 2; b.y = y + gap / 2;
            x += b.w + gap;
            row = Math.max(row, b.h + gap);
            used = Math.max(used, x);
        }
        return Math.max(used, y + row);
    };
    const total = boxes.reduce((n, b) => n + b.w * b.h, 0);
    const widest = Math.max(...boxes.map((b) => b.w));
    // the gap is a margin of the square that comes out: guess its size, then pack again with that
    let side = Math.sqrt(total) || widest || 1;
    let best = Infinity, bestWidth = widest;
    for (let pass = 0; pass < 2; pass++) {
        const gap = margin * side;
        best = Infinity;
        for (const f of [0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.75, 2]) {
            const width = Math.max(widest + gap, Math.sqrt(total) * f);
            const s = shelves(width, gap);
            if (s < best) { best = s; bestWidth = width; }
        }
        side = best;
    }
    const size = shelves(bestWidth, margin * side) || 1;
    for (const b of boxes) {
        b.loops.forEach((l, i) => {
            edit.loopData[l][o] = (b.r[i][0] - b.x0 + b.x) / size;
            edit.loopData[l][o + 1] = (b.r[i][1] - b.y0 + b.y) / size;
        });
    }
}

/** Marks (or clears) the selected edges as seams; returns how many changed. */
export function markSeams(edit: EditMesh, on: boolean): number {
    let n = 0;
    for (const e of edit.selectedEdges) {
        if (edit.seams.has(e) === on) continue;
        if (on) edit.seams.add(e); else edit.seams.delete(e);
        n++;
    }
    return n;
}

/** Marks the edges where the selected faces' UV islands meet as seams (Blender's Seams from Islands). */
export function seamsFromIslands(edit: EditMesh): number {
    const o = edit.ensureUVs();
    const faces = new Set(edit.selectedFaces);
    let n = 0;
    const edges = new Set<number>();
    for (const f of faces) for (const e of edit.faceEdges(f)) edges.add(e);
    for (const e of edges) {
        const fs = edit.edgeFaces(e).filter((f) => faces.has(f));
        if (fs.length < 2 || edit.seams.has(e)) continue;
        if (fs.slice(1).some((f) => !uvJoined(edit, o, e, fs[0], f))) { edit.seams.add(e); n++; }
    }
    return n;
}

/** The UV lines of faces (pairs of points), for drawing a UV view. */
export function uvLines(edit: EditMesh, faces: Iterable<number>): number[] {
    const o = edit.loopLayout.find((l) => l.name === 'uv' && l.itemSize === 2)?.offset;
    if (o === undefined) return [];
    const out: number[] = [];
    for (const f of faces) {
        const loops = edit.faceLoops[f];
        for (let i = 0; i < loops.length; i++) {
            const a = edit.loopData[loops[i]], b = edit.loopData[loops[(i + 1) % loops.length]];
            out.push(a[o], a[o + 1], b[o], b[o + 1]);
        }
    }
    return out;
}
