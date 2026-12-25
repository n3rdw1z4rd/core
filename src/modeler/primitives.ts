import { EditMesh } from './mesh';

/** The shapes the modeler can add, as Blender's Add → Mesh. @category Modeler */
export type PrimitiveKind = 'plane' | 'cube' | 'circle' | 'uv-sphere' | 'ico-sphere' | 'cylinder' | 'cone' | 'torus';

/** What each primitive is called, as an object's name and in the Add menu. @category Modeler */
export const PRIMITIVE_NAMES: Record<PrimitiveKind, string> = {
    plane: 'Plane', cube: 'Cube', circle: 'Circle', 'uv-sphere': 'Sphere', 'ico-sphere': 'Icosphere', cylinder: 'Cylinder', cone: 'Cone', torus: 'Torus',
};

/**
 * A primitive's sizes, as Blender's defaults: 2 m across (a radius of 1 m), Y up, its middle at
 * the origin (a plane and a circle lie flat on it).
 *
 * @category Modeler
 */
export interface PrimitiveOptions {
    /** a cube's or a plane's size; default 2 */
    size?: number;
    /** default 1 (a torus: from its middle to the middle of its tube) */
    radius?: number;
    /** a torus's tube; default 0.25 */
    minorRadius?: number;
    /** a cylinder's or a cone's height; default 2 */
    depth?: number;
    /** round a circle, cylinder or cone, or a sphere's or torus's way round; default 32 (torus 48) */
    segments?: number;
    /** a UV sphere's rings (16) or a torus's round its tube (12) */
    rings?: number;
    /** an ico sphere's, as Blender counts them (1: the icosahedron, 20 faces); default 2 (80 faces) */
    subdivisions?: number;
}

/**
 * Builds a primitive as an edit mesh, with normals and UVs on its corners, facing outward (a
 * plane and a circle face up): quads where Blender's are, and shaded as they look best (spheres
 * and the torus smooth, cylinders and cones smooth round their sides with hard rims, the rest
 * flat).
 *
 * @category Modeler
 */
export function buildPrimitive(kind: PrimitiveKind, options: PrimitiveOptions = {}): EditMesh {
    const m = new EditMesh();
    m.name = PRIMITIVE_NAMES[kind];
    // each corner: a normal (worked out below), then a UV
    m.loopLayout = [
        { name: 'normal', itemSize: 3, normalized: false, array: 'Float32Array', offset: 0 },
        { name: 'uv', itemSize: 2, normalized: false, array: 'Float32Array', offset: 3 },
    ];
    const face = (verts: number[], uvs: [number, number][]) => m.addFace(verts, uvs.map(([u, v]) => [0, 0, 0, u, v]));
    const r = options.radius ?? 1;
    const TAU = Math.PI * 2;
    let shade: 'flat' | 'smooth' | 'auto' = 'flat';
    let closed = true;

    if (kind === 'plane' || kind === 'cube') {
        const h = (options.size ?? 2) / 2;
        if (kind === 'plane') {
            closed = false;
            const v = [[-h, h], [h, h], [h, -h], [-h, -h]].map(([x, z]) => m.addVertex(x, 0, z));
            face(v, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        } else {
            const at = (x: number, y: number, z: number) => (x > 0 ? 1 : 0) + (y > 0 ? 2 : 0) + (z > 0 ? 4 : 0);
            for (let i = 0; i < 8; i++) m.addVertex(i & 1 ? h : -h, i & 2 ? h : -h, i & 4 ? h : -h);
            const quad: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
            // each side: its four corners, going round
            for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]] as const) {
                const [a, b] = [(axis + 1) % 3, (axis + 2) % 3];
                const corner = (s: number, t: number) => {
                    const p = [0, 0, 0];
                    p[axis] = sign;
                    p[a] = s;
                    p[b] = t;
                    return at(p[0], p[1], p[2]);
                };
                face([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], quad);
            }
        }
    } else if (kind === 'circle') {
        closed = false;
        const n = Math.max(3, options.segments ?? 32);
        const v = Array.from({ length: n }, (_, j) => m.addVertex(Math.cos((j / n) * TAU) * r, 0, -Math.sin((j / n) * TAU) * r));
        face(v, v.map((_, j) => [0.5 + Math.cos((j / n) * TAU) / 2, 0.5 + Math.sin((j / n) * TAU) / 2]));
    } else if (kind === 'uv-sphere') {
        shade = 'smooth';
        const seg = Math.max(3, options.segments ?? 32);
        const rings = Math.max(2, options.rings ?? 16);
        const top = m.addVertex(0, r, 0);
        const ring: number[][] = [];
        for (let i = 1; i < rings; i++) {
            const t = (i / rings) * Math.PI;
            ring.push(Array.from({ length: seg }, (_, j) => m.addVertex(Math.sin(t) * Math.cos((j / seg) * TAU) * r, Math.cos(t) * r, Math.sin(t) * Math.sin((j / seg) * TAU) * r)));
        }
        const bottom = m.addVertex(0, -r, 0);
        const uv = (i: number, j: number): [number, number] => [j / seg, 1 - i / rings];
        for (let j = 0; j < seg; j++) {
            const k = (j + 1) % seg;
            face([top, ring[0][k], ring[0][j]], [[(j + 0.5) / seg, 1], uv(1, j + 1), uv(1, j)]);
            for (let i = 0; i < rings - 2; i++) face([ring[i][j], ring[i][k], ring[i + 1][k], ring[i + 1][j]], [uv(i + 1, j), uv(i + 1, j + 1), uv(i + 2, j + 1), uv(i + 2, j)]);
            face([ring[rings - 2][j], ring[rings - 2][k], bottom], [uv(rings - 1, j), uv(rings - 1, j + 1), [(j + 0.5) / seg, 0]]);
        }
    } else if (kind === 'ico-sphere') {
        shade = 'smooth';
        const g = (1 + Math.sqrt(5)) / 2;
        let points: [number, number, number][] = [
            [-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1],
        ];
        let tris: [number, number, number][] = [
            [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
            [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
        ];
        // (as Blender counts: 1 is the icosahedron itself)
        for (let s = 1; s < Math.max(1, Math.min(7, options.subdivisions ?? 2)); s++) {
            const mid = new Map<string, number>();
            const half = (a: number, b: number) => {
                const key = a < b ? `${a},${b}` : `${b},${a}`;
                let i = mid.get(key);
                if (i === undefined) {
                    i = points.length;
                    points.push([0, 1, 2].map((c) => (points[a][c] + points[b][c]) / 2) as [number, number, number]);
                    mid.set(key, i);
                }
                return i;
            };
            tris = tris.flatMap(([a, b, c]) => {
                const [ab, bc, ca] = [half(a, b), half(b, c), half(c, a)];
                return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]] as [number, number, number][];
            });
        }
        points = points.map((p) => {
            const l = Math.hypot(...p);
            return p.map((x) => (x / l) * r) as [number, number, number];
        });
        const v = points.map((p) => m.addVertex(...p));
        const uvOf = (p: [number, number, number]): [number, number] => [Math.atan2(p[2], p[0]) / TAU + 0.5, Math.asin(Math.max(-1, Math.min(1, p[1] / r))) / Math.PI + 0.5];
        for (const t of tris) {
            const uvs = t.map((i) => uvOf(points[i]));
            // across the seam: the corners on the far side go round once more
            if (Math.max(...uvs.map((u) => u[0])) - Math.min(...uvs.map((u) => u[0])) > 0.5) for (const u of uvs) if (u[0] < 0.5) u[0] += 1;
            face(t.map((i) => v[i]), uvs);
        }
    } else if (kind === 'cylinder' || kind === 'cone') {
        shade = 'auto';
        const n = Math.max(3, options.segments ?? 32);
        const h = (options.depth ?? 2) / 2;
        const round = (y: number) => Array.from({ length: n }, (_, j) => m.addVertex(Math.cos((j / n) * TAU) * r, y, Math.sin((j / n) * TAU) * r));
        const capUv = (j: number): [number, number] => [0.5 + Math.cos((j / n) * TAU) / 2, 0.5 + Math.sin((j / n) * TAU) / 2];
        const low = round(-h);
        if (kind === 'cylinder') {
            const high = round(h);
            for (let j = 0; j < n; j++) {
                const k = (j + 1) % n;
                face([low[j], low[k], high[k], high[j]], [[j / n, 0], [(j + 1) / n, 0], [(j + 1) / n, 1], [j / n, 1]]);
            }
            face([...high].reverse(), [...high.keys()].reverse().map(capUv));
        } else {
            const apex = m.addVertex(0, h, 0);
            for (let j = 0; j < n; j++) face([low[j], low[(j + 1) % n], apex], [[j / n, 0], [(j + 1) / n, 0], [(j + 0.5) / n, 1]]);
        }
        face(low, [...low.keys()].map(capUv));
    } else {
        shade = 'smooth';
        const seg = Math.max(3, options.segments ?? 48);
        const rings = Math.max(3, options.rings ?? 12);
        const tube = options.minorRadius ?? 0.25;
        const v: number[][] = [];
        for (let i = 0; i < seg; i++) {
            const a = (i / seg) * TAU;
            v.push(Array.from({ length: rings }, (_, j) => {
                const b = (j / rings) * TAU;
                const d = r + tube * Math.cos(b);
                return m.addVertex(d * Math.cos(a), tube * Math.sin(b), d * Math.sin(a));
            }));
        }
        for (let i = 0; i < seg; i++) {
            for (let j = 0; j < rings; j++) {
                const [i2, j2] = [(i + 1) % seg, (j + 1) % rings];
                face([v[i][j], v[i2][j], v[i2][j2], v[i][j2]], [[i / seg, j / rings], [(i + 1) / seg, j / rings], [(i + 1) / seg, (j + 1) / rings], [i / seg, (j + 1) / rings]]);
            }
        }
    }

    const all = Array.from({ length: m.faceCount }, (_, f) => f);
    // the faces were made going whichever way round: turn them outward (a flat one, up)
    if (closed) m.recalculateOutside(all);
    else if (m.faceNormal(0)[1] < 0) m.flipFaces(all);
    if (shade === 'flat') m.shadeFlat(all);
    else m.shadeSmooth(all, shade === 'auto' ? 30 : undefined);
    m.clearSelection();
    return m;
}
