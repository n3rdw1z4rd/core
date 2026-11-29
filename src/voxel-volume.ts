/**
 * Voxel data a mesher can read: look a voxel up, and list the solid ones. {@link Map3D} is one
 * as it is, and so is {@link VoxelVolume}; a view onto part of a bigger volume (one chunk of it,
 * see {@link VoxelVolume.view}) can be one too. `buildVoxelGeometry` in
 * `@n3rdw1z4rd/core/three` meshes any of them.
 *
 * @category Voxels
 */
export interface VoxelSource {
    /** the value that means empty: `get()` returns it for empty cells, and `forEach()` never visits it */
    readonly defaultValue: number,
    /** value at integer (x, y, z); `defaultValue` where empty, including outside the data */
    get(x: number, y: number, z: number): number,
    /** calls `callback` once for each solid voxel to mesh (in any order) */
    forEach(callback: (x: number, y: number, z: number, value: number) => void): void,
}

/**
 * A box of voxel cells, from (x, y, z), `width` (x) by `height` (y) by `depth` (z).
 *
 * @category Voxels
 */
export interface VoxelBox {
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
}

/**
 * A dense, fixed-size box of voxels, one byte each: 0 is empty and 1-255 are palette indices (the
 * same values as MagicaVoxel's .vox files). Cells run from (0, 0, 0) to (width - 1, height - 1,
 * depth - 1): width along x, height along y, depth along z, so with three.js's Y up, height is up.
 * (.vox files are Z-up: their models' y and z swap when read into a VoxelVolume this way.)
 * Reading outside the cells gives 0 and writing outside them does nothing.
 *
 * Compared to {@link Map3D} (sparse and unbounded, any number per cell) it costs a byte per cell
 * whether or not it's filled, and lookups are plain array indexing: suited to models and chunks,
 * where most of the box is used or the box is small.
 *
 * ```ts
 * const model = new VoxelVolume(32, 32, 32);
 * model.fill({ x: 0, y: 0, z: 0, width: 32, height: 1, depth: 32 }, 1); // a floor of palette index 1
 * model.set(16, 1, 16, 2);
 *
 * // mesh one 16^3 chunk of it: faces against the rest of the model are culled
 * const geometry = buildVoxelGeometry(model.view({ x: 16, y: 0, z: 16, width: 16, height: 16, depth: 16 }), { palette });
 * ```
 *
 * @category Voxels
 */
export class VoxelVolume implements VoxelSource {
    /** always 0: empty */
    readonly defaultValue = 0;

    readonly width: number;
    readonly height: number;
    readonly depth: number;
    /** the cells, x fastest, then y, then z: (x, y, z) is at `x + width * (y + height * z)`; shared, not a copy */
    readonly data: Uint8Array;

    /**
     * @param data existing cells to use as is (not copied); must be `width * height * depth` long
     */
    constructor(width: number, height: number, depth: number, data?: Uint8Array) {
        if (![width, height, depth].every((n) => Number.isInteger(n) && n > 0)) {
            throw new RangeError(`VoxelVolume: size must be positive integers, got ${width} x ${height} x ${depth}`);
        }

        const cells = width * height * depth;

        if (data && data.length !== cells) {
            throw new RangeError(`VoxelVolume: data has ${data.length} cells, ${width} x ${height} x ${depth} needs ${cells}`);
        }

        this.width = width;
        this.height = height;
        this.depth = depth;
        this.data = data ?? new Uint8Array(cells);
    }

    /** Whether integer (x, y, z) is inside the volume. */
    inBounds(x: number, y: number, z: number): boolean {
        return x >= 0 && y >= 0 && z >= 0 && x < this.width && y < this.height && z < this.depth;
    }

    /** Index of (x, y, z) in `data` (no bounds check). */
    indexOf(x: number, y: number, z: number): number {
        return x + this.width * (y + this.height * z);
    }

    /** Value at integer (x, y, z); 0 if empty or outside. */
    get(x: number, y: number, z: number): number {
        return this.inBounds(x, y, z) ? this.data[x + this.width * (y + this.height * z)] : 0;
    }

    /**
     * Sets integer (x, y, z) to `value` (0-255; 0, the default, empties it). Ignored outside the
     * volume.
     *
     * @returns whether the cell changed
     */
    set(x: number, y: number, z: number, value: number = 0): boolean {
        if (!this.inBounds(x, y, z)) return false;

        const i = x + this.width * (y + this.height * z);

        if (this.data[i] === value) return false;

        this.data[i] = value;

        return true;
    }

    /** Sets every cell of `box` that's inside the volume to `value`. */
    fill(box: VoxelBox, value: number): void {
        const { x0, y0, z0, x1, y1, z1 } = this._clip(box);

        for (let z = z0; z < z1; z++) for (let y = y0; y < y1; y++) {
            const row = this.indexOf(0, y, z);
            this.data.fill(value, row + x0, row + x1);
        }
    }

    /** Empties every cell. */
    clear(): void {
        this.data.fill(0);
    }

    /** Number of solid (non-zero) cells. Counts them, so it takes time in proportion to the volume. */
    count(): number {
        let n = 0;

        for (let i = 0; i < this.data.length; i++) if (this.data[i]) n++;

        return n;
    }

    /** Calls `callback` for every solid cell, x fastest, then y, then z. */
    forEach(callback: (x: number, y: number, z: number, value: number) => void): void {
        this.forEachIn({ x: 0, y: 0, z: 0, width: this.width, height: this.height, depth: this.depth }, callback);
    }

    /** Calls `callback` for every solid cell inside `box` (clipped to the volume), x fastest, then y, then z. */
    forEachIn(box: VoxelBox, callback: (x: number, y: number, z: number, value: number) => void): void {
        const { x0, y0, z0, x1, y1, z1 } = this._clip(box);
        const data = this.data;

        for (let z = z0; z < z1; z++) for (let y = y0; y < y1; y++) {
            let i = this.indexOf(x0, y, z);

            for (let x = x0; x < x1; x++, i++) {
                const value = data[i];
                if (value) callback(x, y, z, value);
            }
        }
    }

    /**
     * A {@link VoxelSource} for the cells in `box` (e.g. one chunk): `forEach` lists only those,
     * while `get` reads the whole volume, so a mesh of the view culls faces against its
     * neighbours and shades them with their ambient occlusion. Live: later changes show through.
     */
    view(box: VoxelBox): VoxelSource {
        return {
            defaultValue: 0,
            get: (x: number, y: number, z: number) => this.get(x, y, z),
            forEach: (callback) => this.forEachIn(box, callback),
        };
    }

    /** A copy, with its own data. */
    clone(): VoxelVolume {
        return new VoxelVolume(this.width, this.height, this.depth, this.data.slice());
    }

    /**
     * A new volume of the given size holding this one's cells, moved by `offset` (cells pushed
     * outside the new size are dropped). This volume is left as it is.
     */
    resized(width: number, height: number, depth: number, offset: { x: number, y: number, z: number } = { x: 0, y: 0, z: 0 }): VoxelVolume {
        const out = new VoxelVolume(width, height, depth);

        this.forEach((x, y, z, value) => out.set(x + offset.x, y + offset.y, z + offset.z, value));

        return out;
    }

    // box -> integer bounds inside the volume, [x0, x1) etc.; empty if they don't overlap
    private _clip(box: VoxelBox) {
        const x0 = Math.max(0, Math.floor(box.x)), x1 = Math.min(this.width, Math.floor(box.x + box.width));
        const y0 = Math.max(0, Math.floor(box.y)), y1 = Math.min(this.height, Math.floor(box.y + box.height));
        const z0 = Math.max(0, Math.floor(box.z)), z1 = Math.min(this.depth, Math.floor(box.z + box.depth));

        return { x0, y0, z0, x1: Math.max(x0, x1), y1: Math.max(y0, y1), z1: Math.max(z0, z1) };
    }
}
