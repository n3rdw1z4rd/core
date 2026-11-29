import { BufferGeometry, Color, Float32BufferAttribute, Uint16BufferAttribute, Uint32BufferAttribute } from 'three';
import { Map3D } from '../map3d';
import { Random } from '../random';
import type { ColorPalette } from '../color-palette';

/**
 * Voxel data {@link buildVoxelGeometry} can mesh: anything that can look up a voxel and list the
 * solid ones. A {@link Map3D} is one as it is; a dense volume (e.g. a `Uint8Array` with 0 = empty,
 * as in MagicVoxel's .vox files) or a view onto part of a bigger volume (one chunk of it) can be
 * one too, without copying its voxels into a `Map3D` first.
 *
 * ```ts
 * // a 32^3 chunk of a dense 256^3 volume: faces are listed for the chunk's voxels only, but
 * // `get` reads the whole volume, so faces against neighbouring chunks are culled (no `neighbor` needed)
 * const chunk: VoxelSource = {
 *     defaultValue: 0,
 *     get: (x, y, z) => volume.get(x, y, z),       // 0 outside the volume
 *     forEach: (fn) => volume.forEachIn(box, fn),  // only the solid voxels inside the chunk
 * };
 * ```
 *
 * @category Voxels
 */
export interface VoxelSource {
    /** the value that means empty: `get()` returns it for empty cells, and `forEach()` never visits it */
    readonly defaultValue: number,
    /** value at integer (x, y, z); `defaultValue` where empty, including outside the data */
    get(x: number, y: number, z: number): number,
    /** calls `callback` once for each solid voxel to mesh (in any order: the output is sorted) */
    forEach(callback: (x: number, y: number, z: number, value: number) => void): void,
}

/**
 * Options for {@link buildVoxelGeometry} and {@link VoxelGeometry}.
 *
 * @category Voxels
 */
export interface BuildVoxelGeometryOptions {
    /** voxel value -> 0xRRGGBB (sRGB) */
    palette?: ColorPalette,
    /** color for values the palette doesn't cover; default: a stable color hashed from the value */
    missingColor?: number,
    /** voxel lookup where this map has none (e.g. neighbouring chunks) */
    neighbor?: (x: number, y: number, z: number) => number,
    /** also emit faces between two solid voxels. Default false. */
    includeHiddenFaces?: boolean,
    /** merge same-looking faces into larger quads. Default true. */
    greedy?: boolean,
    /** darken vertices in corners and creases. Default true. */
    ambientOcclusion?: boolean,
    /** 0..1: how dark the most occluded corner gets. Default 0.5. */
    aoStrength?: number,
    /** rebuild into this geometry instead of creating one */
    target?: BufferGeometry,
    /**
     * How to mesh; every strategy gives exactly the same geometry. `'dense'` copies the voxels'
     * bounding box into flat arrays first (fast); `'sparse'` works from hash maps (for voxels
     * spread far apart, where that box would be huge). Default `'auto'`: dense unless the box is
     * much bigger than the voxels need.
     */
    strategy?: 'auto' | 'dense' | 'sparse',
}

interface Face {
    u: number,
    v: number,
    color: number,
    /** per corner (0,0) (1,0) (1,1) (0,1) in (u, v): 0 = most occluded, 3 = open */
    ao: number[],
    /** faces with the same signature may be merged: color and the four AO values */
    sig: number,
}

// numeric (u, v) key within one slice; about ±33 million per axis
const cellKey = (u: number, v: number): number => (u + 0x2000000) * 0x4000000 + (v + 0x2000000);

// numeric plane key: slice, axis (0-2) and side; sorts by slice, then axis and side
const planeKey = (d: number, side: number, slice: number): number => (slice + 0x2000000) * 8 + d * 2 + (side > 0 ? 1 : 0);

/**
 * Builds a mesh for the voxels in `voxels`: one quad per visible face, merged into larger quads
 * (`greedy`) and shaded with per-vertex ambient occlusion. A voxel's value is its palette index;
 * the source's default value means empty. `voxels` is a {@link Map3D} or any other
 * {@link VoxelSource}.
 *
 * Positions are in the source's own coordinates, so a chunk stored in chunk-local coordinates is
 * placed by positioning its mesh. Pass `neighbor` so faces against neighbouring chunks are culled
 * and their voxels count for ambient occlusion (or give a source whose `get` already sees them).
 *
 * The geometry has position, normal and color attributes and an index; use a material with
 * `vertexColors: true`. The output is deterministic: the same voxels and options always produce
 * the same buffers.
 *
 * ```ts
 * const voxels = new Map3D();
 * voxels.setArea(0, 0, 0, 7, 0, 7, 0); // 8x1x8 slab of palette index 0
 * voxels.set(3, 1, 3, 1);
 *
 * const geometry = buildVoxelGeometry(voxels, { palette: [0x55aa33, 0x8b5a2b] });
 * scene.add(new Mesh(geometry, new MeshLambertMaterial({ vertexColors: true })));
 * ```
 *
 * @returns `options.target` if given, otherwise a new geometry
 * @category Voxels
 */
export function buildVoxelGeometry(voxels: VoxelSource, options: BuildVoxelGeometryOptions = {}): BufferGeometry {
    const settings = resolveOptions(voxels, options);
    const strategy = options.strategy ?? 'auto';

    // the voxels to mesh, listed once (their bounding box decides the strategy)
    const xs: number[] = [], ys: number[] = [], zs: number[] = [], values: number[] = [];
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];

    voxels.forEach((x: number, y: number, z: number, value: number) => {
        xs.push(x); ys.push(y); zs.push(z); values.push(value);

        if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
        if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
        if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
    });

    // the box plus a 1-cell border: every cell a face or its ambient occlusion looks at
    const cells = xs.length ? (max[0] - min[0] + 3) * (max[1] - min[1] + 3) * (max[2] - min[2] + 3) : 0;
    const dense = strategy === 'dense' || (strategy === 'auto' && cells <= Math.max(DENSE_MIN_CELLS, xs.length * DENSE_CELLS_PER_VOXEL));

    const mesh = !xs.length
        ? new MeshData()
        : dense
            ? meshDense(voxels, settings, xs, ys, zs, values, min, max)
            : meshSparse(voxels, settings, xs, ys, zs, values);

    const geometry = options.target ?? new BufferGeometry();

    geometry.setAttribute('position', new Float32BufferAttribute(mesh.positions.subarray(0, mesh.vertices * 3), 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(mesh.normals.subarray(0, mesh.vertices * 3), 3));
    geometry.setAttribute('color', new Float32BufferAttribute(mesh.colors.subarray(0, mesh.vertices * 3), 3));
    // (16-bit indices while they fit, as three's setIndex(number[]) picks: 65535 is reserved for primitive restart)
    const indices = mesh.indices.subarray(0, mesh.indexCount);
    geometry.setIndex(mesh.vertices > 65535 ? new Uint32BufferAttribute(indices.slice(), 1) : new Uint16BufferAttribute(Uint16Array.from(indices), 1));

    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    return geometry;
}

// 'auto' meshes densely while the box (with its border) has at most this many cells per voxel, or this many in all
const DENSE_CELLS_PER_VOXEL = 64;
const DENSE_MIN_CELLS = 64 * 64 * 64;

interface Settings {
    empty: number,
    neighbor?: (x: number, y: number, z: number) => number,
    includeHiddenFaces: boolean,
    greedy: boolean,
    ambientOcclusion: boolean,
    aoStrength: number,
    colorOf: (value: number) => number,
}

function resolveOptions(voxels: VoxelSource, options: BuildVoxelGeometryOptions): Settings {
    const palette = options.palette ?? [];

    return {
        empty: voxels.defaultValue,
        neighbor: options.neighbor,
        includeHiddenFaces: options.includeHiddenFaces ?? false,
        greedy: options.greedy ?? true,
        ambientOcclusion: options.ambientOcclusion ?? true,
        aoStrength: options.aoStrength ?? 0.5,
        colorOf: (value: number): number => palette[value] ?? options.missingColor ?? (Random.uint(value, 1) & 0xffffff),
    };
}

/** growable output buffers; one quad at a time */
class MeshData {
    positions = new Float32Array(1024 * 3);
    normals = new Float32Array(1024 * 3);
    colors = new Float32Array(1024 * 3);
    indices = new Uint32Array(1536);
    vertices = 0;
    indexCount = 0;

    private readonly corner = [0, 0, 0];
    private readonly linear = new Color();
    private readonly linearOf = new Map<number, [number, number, number]>();

    /**
     * One quad on plane (d, side, slice), from (u, v) to (u + width, v + height); `ao` per corner
     * (0,0) (1,0) (1,1) (0,1), 0 = most occluded.
     */
    quad(d: number, side: number, slice: number, u: number, v: number, width: number, height: number, color: number, ao: ArrayLike<number>, aoStrength: number): void {
        if ((this.vertices + 4) * 3 > this.positions.length) {
            this.positions = grow(this.positions);
            this.normals = grow(this.normals);
            this.colors = grow(this.colors);
        }
        if (this.indexCount + 6 > this.indices.length) this.indices = grow(this.indices);

        let rgb = this.linearOf.get(color);

        if (!rgb) {
            this.linear.setHex(color); // sRGB hex -> three's (linear) working color space
            rgb = [this.linear.r, this.linear.g, this.linear.b];
            this.linearOf.set(color, rgb);
        }

        const ud = (d + 1) % 3;
        const vd = (d + 2) % 3;
        const base = this.vertices;
        const corner = this.corner;

        for (let c = 0; c < 4; c++) {
            corner[d] = slice;
            corner[ud] = u + (c === 1 || c === 2 ? width : 0);
            corner[vd] = v + (c >= 2 ? height : 0);

            const i = (base + c) * 3;
            const shade = 1 - aoStrength * (3 - ao[c]) / 3;

            this.positions[i] = corner[0]; this.positions[i + 1] = corner[1]; this.positions[i + 2] = corner[2];
            this.normals[i] = d === 0 ? side : 0; this.normals[i + 1] = d === 1 ? side : 0; this.normals[i + 2] = d === 2 ? side : 0;
            this.colors[i] = rgb[0] * shade; this.colors[i + 1] = rgb[1] * shade; this.colors[i + 2] = rgb[2] * shade;
        }

        this.vertices += 4;

        // split along the diagonal with the brighter ends, so a dark corner doesn't streak across the quad
        const tris = ao[0] + ao[2] >= ao[1] + ao[3] ? TRIS_A : TRIS_B;

        for (let t = 0; t < 6; t += 3) {
            // (u, v) counter-clockwise faces +d; flip the winding for -d faces
            this.indices[this.indexCount++] = base + tris[t];
            this.indices[this.indexCount++] = base + tris[side > 0 ? t + 1 : t + 2];
            this.indices[this.indexCount++] = base + tris[side > 0 ? t + 2 : t + 1];
        }
    }
}

const TRIS_A = [0, 1, 2, 0, 2, 3];
const TRIS_B = [0, 1, 3, 1, 2, 3];

function grow<T extends Float32Array | Uint32Array>(array: T): T {
    const bigger = new (array.constructor as new (length: number) => T)(array.length * 2);
    bigger.set(array);
    return bigger;
}

/**
 * The bounding box (plus a 1-cell border) copied into flat arrays once: which cells are solid,
 * then each plane's faces as a grid of signatures, merged by scanning it.
 */
function meshDense(
    voxels: VoxelSource, settings: Settings,
    xs: number[], ys: number[], zs: number[], values: number[],
    min: number[], max: number[],
): MeshData {
    const { empty, neighbor, includeHiddenFaces, greedy, ambientOcclusion, aoStrength, colorOf } = settings;

    // grid over [min - 1, max + 1] per axis; x fastest, then y, then z
    const W = max[0] - min[0] + 3, H = max[1] - min[1] + 3, D = max[2] - min[2] + 3;
    const X0 = min[0] - 1, Y0 = min[1] - 1, Z0 = min[2] - 1;
    const stride = [1, W, W * H];
    const solid = new Uint8Array(W * H * D);
    const listed = new Uint8Array(W * H * D);

    for (let n = 0; n < xs.length; n++) {
        const i = (xs[n] - X0) + (ys[n] - Y0) * W + (zs[n] - Z0) * W * H;
        listed[i] = 1;
        // (a listed value is solid unless it is the empty value itself: then, as everywhere, get() decides)
        if (values[n] !== empty) solid[i] = 1;
    }

    // every other cell: a Map3D lists all it holds, so only `neighbor` can add to it; any other source is asked
    const complete = voxels instanceof Map3D;

    if (!complete || neighbor) {
        let i = 0;

        for (let z = Z0; z < Z0 + D; z++) for (let y = Y0; y < Y0 + H; y++) for (let x = X0; x < X0 + W; x++, i++) {
            if (solid[i]) continue;
            if (listed[i] && complete) { if (neighbor && neighbor(x, y, z) !== empty) solid[i] = 1; continue; }

            let value = complete ? empty : voxels.get(x, y, z);
            if (value === empty && neighbor) value = neighbor(x, y, z);
            if (value !== empty) solid[i] = 1;
        }
    }

    // faces, plane by plane: (axis d, side, slice) -> signature per (u, v) cell of the box, -1 = none
    interface Plane { d: number, side: number, slice: number, nu: number, nv: number, sig: Float64Array }
    const planes = new Map<number, Plane>();
    const size = [W - 2, H - 2, D - 2];
    const p = [0, 0, 0];
    const ao = [3, 3, 3, 3];

    for (let n = 0; n < xs.length; n++) {
        p[0] = xs[n]; p[1] = ys[n]; p[2] = zs[n];

        const i = (p[0] - X0) + (p[1] - Y0) * W + (p[2] - Z0) * W * H;
        const color = colorOf(values[n]);

        for (let d = 0; d < 3; d++) {
            const ud = (d + 1) % 3, vd = (d + 2) % 3;
            const su = stride[ud], sv = stride[vd];

            for (const side of SIDES) {
                const f = i + side * stride[d]; // the cell this face looks into

                if (!includeHiddenFaces && solid[f]) continue;

                if (ambientOcclusion) {
                    // as cornerOcclusion(): the eight cells around the front cell, in the face's plane
                    const um = solid[f - su], up = solid[f + su], vm = solid[f - sv], vp = solid[f + sv];
                    ao[0] = um && vm ? 0 : 3 - (um + vm + solid[f - su - sv]);
                    ao[1] = up && vm ? 0 : 3 - (up + vm + solid[f + su - sv]);
                    ao[2] = up && vp ? 0 : 3 - (up + vp + solid[f + su + sv]);
                    ao[3] = um && vp ? 0 : 3 - (um + vp + solid[f - su + sv]);
                }

                const slice = p[d] + (side > 0 ? 1 : 0);
                const key = planeKey(d, side, slice);
                let plane = planes.get(key);

                if (!plane) {
                    const nu = size[ud], nv = size[vd];
                    plane = { d, side, slice, nu, nv, sig: new Float64Array(nu * nv).fill(-1) };
                    planes.set(key, plane);
                }

                // (a later listing of the same cell replaces the earlier one, as in the sparse path)
                plane.sig[(p[vd] - min[vd]) * plane.nu + (p[ud] - min[ud])] = color * 256 + ao[0] * 64 + ao[1] * 16 + ao[2] * 4 + ao[3];
            }
        }
    }

    const mesh = new MeshData();
    const cornerAo = [0, 0, 0, 0];

    // deterministic output: planes in key order, faces row by row (v, then u)
    for (const key of [...planes.keys()].sort((a, b) => a - b)) {
        const { d, side, slice, nu, nv, sig } = planes.get(key)!;
        const ud = (d + 1) % 3, vd = (d + 2) % 3;
        const used = new Uint8Array(nu * nv);

        for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++) {
            const k = v * nu + u, s = sig[k];

            if (s < 0 || used[k]) continue;

            let width = 1, height = 1;

            if (greedy) {
                while (u + width < nu && sig[k + width] === s && !used[k + width]) width++;

                grow: while (v + height < nv) {
                    for (let du = 0; du < width; du++) {
                        const kk = (v + height) * nu + u + du;
                        if (sig[kk] !== s || used[kk]) break grow;
                    }

                    height++;
                }
            }

            for (let dv = 0; dv < height; dv++) used.fill(1, (v + dv) * nu + u, (v + dv) * nu + u + width);

            const bits = s % 256;
            cornerAo[0] = bits >> 6; cornerAo[1] = (bits >> 4) & 3; cornerAo[2] = (bits >> 2) & 3; cornerAo[3] = bits & 3;

            mesh.quad(d, side, slice, min[ud] + u, min[vd] + v, width, height, (s - bits) / 256, cornerAo, aoStrength);
        }
    }

    return mesh;
}

const SIDES = [1, -1];

/** Faces kept in hash maps: for voxels spread so far apart that their bounding box would be huge. */
function meshSparse(
    voxels: VoxelSource, settings: Settings,
    xs: number[], ys: number[], zs: number[], values: number[],
): MeshData {
    const { empty, neighbor, includeHiddenFaces, greedy, ambientOcclusion, aoStrength, colorOf } = settings;

    const solid = (x: number, y: number, z: number): boolean => {
        let value = voxels.get(x, y, z);

        if (value === empty && neighbor) value = neighbor(x, y, z);

        return value !== empty;
    };

    // visible faces, grouped by plane: axis d (0 = x, 1 = y, 2 = z), side (+1 / -1) and slice
    const planes = new Map<number, Map<number, Face>>();
    const p = [0, 0, 0];

    for (let n = 0; n < xs.length; n++) {
        const x = xs[n], y = ys[n], z = zs[n];
        const color = colorOf(values[n]);

        for (let d = 0; d < 3; d++) {
            const ud = (d + 1) % 3;
            const vd = (d + 2) % 3;

            for (const side of SIDES) {
                p[0] = x; p[1] = y; p[2] = z;
                p[d] += side; // the cell this face looks into

                if (!includeHiddenFaces && solid(p[0], p[1], p[2])) continue;

                const ao = ambientOcclusion ? cornerOcclusion(solid, p, ud, vd) : [3, 3, 3, 3];
                const slice = (d === 0 ? x : d === 1 ? y : z) + (side > 0 ? 1 : 0);
                const key = planeKey(d, side, slice);

                let plane = planes.get(key);

                if (!plane) {
                    plane = new Map();
                    planes.set(key, plane);
                }

                const u = d === 0 ? y : d === 1 ? z : x;
                const v = d === 0 ? z : d === 1 ? x : y;

                const sig = color * 256 + ao[0] * 64 + ao[1] * 16 + ao[2] * 4 + ao[3];

                plane.set(cellKey(u, v), { u, v, color, ao, sig });
            }
        }
    }

    const mesh = new MeshData();

    // deterministic output: planes and faces in a fixed order
    const keys = [...planes.keys()].sort((a, b) => a - b);

    for (const key of keys) {
        const d = Math.floor(key / 2) % 4;
        const side = key % 2 ? 1 : -1;
        const slice = Math.floor(key / 8) - 0x2000000;
        const plane = planes.get(key)!;
        const faces = [...plane.values()].sort((a, b) => (a.v - b.v) || (a.u - b.u));
        const used = new Set<number>();

        const free = (u: number, v: number, sig: number): boolean => {
            const k = cellKey(u, v);
            return !used.has(k) && plane.get(k)?.sig === sig;
        };

        for (const face of faces) {
            if (used.has(cellKey(face.u, face.v))) continue;

            let width = 1;
            let height = 1;

            if (greedy) {
                while (free(face.u + width, face.v, face.sig)) width++;

                grow: while (true) {
                    for (let du = 0; du < width; du++) {
                        if (!free(face.u + du, face.v + height, face.sig)) break grow;
                    }

                    height++;
                }
            }

            for (let dv = 0; dv < height; dv++) {
                for (let du = 0; du < width; du++) {
                    used.add(cellKey(face.u + du, face.v + dv));
                }
            }

            mesh.quad(d, side, slice, face.u, face.v, width, height, face.color, face.ao, aoStrength);
        }
    }

    return mesh;
}

// classic voxel AO: for each face corner, look at the two edge neighbours and the diagonal one in
// the layer the face looks into. Returns 0 (both edges blocked) .. 3 (nothing blocking).
function cornerOcclusion(
    solid: (x: number, y: number, z: number) => boolean,
    front: number[],
    ud: number,
    vd: number,
): number[] {
    const q = [0, 0, 0];

    const at = (du: number, dv: number): boolean => {
        q[0] = front[0]; q[1] = front[1]; q[2] = front[2];
        q[ud] += du;
        q[vd] += dv;

        return solid(q[0], q[1], q[2]);
    };

    const occlusion = (su: number, sv: number): number => {
        const side1 = at(su, 0);
        const side2 = at(0, sv);

        if (side1 && side2) return 0;

        return 3 - (+side1 + +side2 + +at(su, sv));
    };

    // corners (0,0) (1,0) (1,1) (0,1) of the cell
    return [occlusion(-1, -1), occlusion(1, -1), occlusion(1, 1), occlusion(-1, 1)];
}

/**
 * Geometry that owns its voxels; call `update()` after changing them. See
 * {@link buildVoxelGeometry} for how voxels are meshed, and {@link VoxelMesh} for an editable mesh
 * that tracks changes for you.
 *
 * @category Voxels
 */
export class VoxelGeometry<V extends VoxelSource = Map3D> extends BufferGeometry {
    type = 'VoxelGeometry';

    /** voxel data (palette indices); the source's default value is empty */
    voxels: V;
    /** meshing options used by every `update()` */
    options: Omit<BuildVoxelGeometryOptions, 'target'>;

    /** Builds the geometry right away. Without `voxels`, starts from an empty {@link Map3D}. */
    constructor(voxels?: V, options: Omit<BuildVoxelGeometryOptions, 'target'> = {}) {
        super();

        // (V defaults to Map3D, so leaving `voxels` out gives the Map3D the type promises)
        this.voxels = voxels ?? (new Map3D() as unknown as V);
        this.options = options;

        this.update();
    }

    /** Rebuilds the geometry from `voxels` and `options`. */
    update(): this {
        buildVoxelGeometry(this.voxels, { ...this.options, target: this });

        return this;
    }
}
