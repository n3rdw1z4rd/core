import { BufferAttribute, BufferGeometry, type TypedArray } from 'three';

/**
 * How `EditMesh` holds one attribute of the geometry it came from: its name, how many numbers
 * an item has, and how to write it back.
 *
 * @category Modeler
 */
export interface AttributeLayout {
    /** the attribute's name (`uv`, `skinIndex`…), or `morph:<name>:<i>` for a morph target */
    name: string;
    itemSize: number;
    normalized: boolean;
    /** the typed array it was read from, to write it back the same */
    array: 'Float32Array' | 'Float64Array' | 'Uint8Array' | 'Uint16Array' | 'Uint32Array' | 'Int8Array' | 'Int16Array' | 'Int32Array';
    /** where its numbers start in a vertex's or loop's data */
    offset: number;
}

/** How an edit mesh picks: by vertex, by edge or by face, as Blender's 1, 2 and 3. @category Modeler */
export type SelectMode = 'vertex' | 'edge' | 'face';

/** What an edit mesh has selected, by index: kept for undo. @category Modeler */
export interface MeshSelection {
    mode: SelectMode;
    verts: number[];
    edges: number[];
    faces: number[];
}

/** What {@link EditMesh.fromGeometry} found. @category Modeler */
export interface MeshCounts {
    vertices: number;
    edges: number;
    faces: number;
    loops: number;
    /** edges on one face only: the mesh's open borders */
    boundaryEdges: number;
    /** edges shared by more than two faces */
    nonManifoldEdges: number;
    /** triangles with two corners on one vertex: kept as they were, but not edited */
    degenerate: number;
}

const VERTEX_ATTRIBUTES = new Set(['position', 'skinIndex', 'skinWeight']);

/**
 * An editable mesh, made like Blender's BMesh: vertices, edges, faces, and a **loop** for each
 * corner of each face.
 *
 * - **Vertices** hold the position, and what belongs to the point itself: skin indices and
 *   weights, and morph targets' positions.
 * - **Loops** hold what belongs to a face's corner: normals, UVs, colours, tangents (and morph
 *   targets' normals). A vertex split in the geometry at a UV seam or a hard edge is one vertex
 *   here, with loops that differ.
 * - **Edges** know their faces through their loops (the radial cycle), as many as there are, so
 *   a non-manifold edge, on three faces or more, is fine. Each vertex knows its edges.
 *
 * `fromGeometry` welds the geometry's vertices that are the same point; `toGeometry` splits them
 * again where their loops differ, so a mesh that isn't edited comes back as it was: the same
 * triangles, with the same values on each corner, in the same material groups.
 *
 * Indices are stable: elements are numbered as they're made.
 *
 * @category Modeler
 */
export class EditMesh {
    /** x, y, z of each vertex, one after another */
    readonly positions: number[] = [];
    /** each vertex's data beyond its position, laid out as {@link vertexLayout} */
    readonly vertData: number[][] = [];
    /** the edges at each vertex (its disk) */
    readonly vertEdges: number[][] = [];
    /** the two vertices of each edge */
    readonly edgeVerts: [number, number][] = [];
    /** the loops along each edge, one per face it borders (its radial cycle) */
    readonly edgeLoops: number[][] = [];
    /** each face's loops, in order around it */
    readonly faceLoops: number[][] = [];
    /** each face's material: its group in the geometry (-1: in none) */
    readonly faceMaterial: number[] = [];
    readonly loopVert: number[] = [];
    /** the edge from this loop's vertex to the next loop's */
    readonly loopEdge: number[] = [];
    readonly loopFace: number[] = [];
    /** each loop's data, laid out as {@link loopLayout} */
    readonly loopData: number[][] = [];

    /** the vertex attributes beyond `position`, and where they are in {@link vertData} */
    vertexLayout: AttributeLayout[] = [];
    /** the corner attributes, and where they are in {@link loopData} */
    loopLayout: AttributeLayout[] = [];
    /** the geometry's morph targets are offsets (`morphTargetsRelative`) */
    morphRelative = false;
    /** the geometry had material groups */
    grouped = false;
    /**
     * Triangles that can't be faces here (two corners on one vertex), with their corners' vertex
     * and loop data as they were; written back as they are.
     */
    readonly degenerate: { verts: [number, number, number]; data: number[][]; material: number }[] = [];
    /** the geometry's position array type (and whether it's normalized), kept for writing it back */
    positionArray: AttributeLayout['array'] = 'Float32Array';
    positionNormalized = false;
    name = '';
    userData: Record<string, unknown> = {};
    /**
     * Links back to the geometry the mesh was read from ({@link fromGeometry}): for each vertex,
     * the first of the geometry's vertices welded into it, and for each of the geometry's
     * triangles, its face (-1 for a degenerate one). Empty for a mesh built otherwise, or edited.
     */
    readonly source = { vertex: [] as number[], triangleFace: [] as number[] };

    /** how picking works: by vertex, edge or face */
    mode: SelectMode = 'vertex';
    readonly selectedVerts = new Set<number>();
    readonly selectedEdges = new Set<number>();
    readonly selectedFaces = new Set<number>();

    private readonly edgeIndex = new Map<string, number>();

    get vertexCount(): number { return this.vertEdges.length; }
    get edgeCount(): number { return this.edgeVerts.length; }
    get faceCount(): number { return this.faceLoops.length; }
    get loopCount(): number { return this.loopVert.length; }

    /* ── building ─────────────────────────────────────────────── */

    /** Adds a vertex; returns its index. */
    addVertex(x: number, y: number, z: number, data: number[] = []): number {
        this.positions.push(x, y, z);
        this.vertData.push(data);
        this.vertEdges.push([]);
        return this.vertEdges.length - 1;
    }

    /** The edge between two vertices, made if there's none yet. */
    edge(a: number, b: number): number {
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        let e = this.edgeIndex.get(key);
        if (e === undefined) {
            e = this.edgeVerts.length;
            this.edgeVerts.push(a < b ? [a, b] : [b, a]);
            this.edgeLoops.push([]);
            this.vertEdges[a].push(e);
            this.vertEdges[b].push(e);
            this.edgeIndex.set(key, e);
        }
        return e;
    }

    /** The edge between two vertices, if there is one. */
    findEdge(a: number, b: number): number | undefined {
        return this.edgeIndex.get(a < b ? `${a},${b}` : `${b},${a}`);
    }

    /**
     * Adds a face through these vertices, in order (three or more, each once), with each corner's
     * loop data; returns its index.
     */
    addFace(verts: number[], data: number[][] = [], material = 0): number {
        if (verts.length < 3 || new Set(verts).size !== verts.length) throw new Error('a face needs three vertices or more, each once');
        const f = this.faceLoops.length;
        const loops: number[] = [];
        verts.forEach((v, i) => {
            const l = this.loopVert.length;
            const e = this.edge(v, verts[(i + 1) % verts.length]);
            this.loopVert.push(v);
            this.loopEdge.push(e);
            this.loopFace.push(f);
            this.loopData.push(data[i] ?? []);
            this.edgeLoops[e].push(l);
            loops.push(l);
        });
        this.faceLoops.push(loops);
        this.faceMaterial.push(material);
        return f;
    }

    /**
     * Reads a geometry (indexed or not, triangles) into an edit mesh: welds its vertices that are
     * one point (the same position, skin and morph positions), and keeps what differs per corner
     * (normals, UVs, colours…) on the loops.
     */
    static fromGeometry(geometry: BufferGeometry): EditMesh {
        const m = new EditMesh();
        m.name = geometry.name;
        m.userData = structuredClone(geometry.userData ?? {});
        m.morphRelative = geometry.morphTargetsRelative;
        const position = geometry.getAttribute('position');
        if (!position) return m;
        m.positionArray = arrayName(position.array);
        m.positionNormalized = !!position.normalized;

        // which attributes go with the vertex, and which with the corner
        type Source = { layout: AttributeLayout; attribute: { getComponent(i: number, c: number): number } };
        const vertexSources: Source[] = [];
        const loopSources: Source[] = [];
        const take = (name: string, attribute: any, toVertex: boolean) => {
            const list = toVertex ? vertexSources : loopSources;
            const offset = list.reduce((n, s) => n + s.layout.itemSize, 0);
            list.push({ layout: { name, itemSize: attribute.itemSize, normalized: !!attribute.normalized, array: arrayName(attribute.array), offset }, attribute });
        };
        for (const [name, attribute] of Object.entries(geometry.attributes)) {
            if (name === 'position') continue;
            take(name, attribute, VERTEX_ATTRIBUTES.has(name));
        }
        for (const [name, targets] of Object.entries(geometry.morphAttributes)) {
            targets.forEach((attribute, i) => take(`morph:${name}:${i}`, attribute, name === 'position'));
        }
        m.vertexLayout = vertexSources.map((s) => s.layout);
        m.loopLayout = loopSources.map((s) => s.layout);
        const read = (sources: Source[], i: number) => {
            const out: number[] = [];
            for (const s of sources) for (let c = 0; c < s.layout.itemSize; c++) out.push(s.attribute.getComponent(i, c));
            return out;
        };

        // weld: one vertex for each different point
        const count = position.count;
        const vertOf = new Int32Array(count);
        const welded = new Map<string, number>();
        for (let i = 0; i < count; i++) {
            const p = [position.getX(i), position.getY(i), position.getZ(i)];
            const data = read(vertexSources, i);
            const key = `${p.join(',')}|${data.join(',')}`;
            let v = welded.get(key);
            if (v === undefined) {
                v = m.addVertex(p[0], p[1], p[2], data);
                welded.set(key, v);
                m.source.vertex.push(i);
            }
            vertOf[i] = v;
        }

        // faces: each triangle, in its group's material
        const index = geometry.index;
        const corners = index ? index.count : count;
        const cornerAt = (k: number) => (index ? index.getX(k) : k);
        const materialAt = new Int32Array(Math.floor(corners / 3)).fill(geometry.groups.length ? -1 : 0);
        m.grouped = geometry.groups.length > 0;
        for (const g of geometry.groups) {
            const end = Math.min(corners, g.start + g.count);
            for (let k = g.start - (g.start % 3); k + 2 < end; k += 3) materialAt[k / 3] = g.materialIndex ?? 0;
        }
        for (let t = 0; t * 3 + 2 < corners; t++) {
            const src = [cornerAt(t * 3), cornerAt(t * 3 + 1), cornerAt(t * 3 + 2)];
            const verts = src.map((i) => vertOf[i]) as [number, number, number];
            const data = src.map((i) => read(loopSources, i));
            if (verts[0] === verts[1] || verts[1] === verts[2] || verts[0] === verts[2]) {
                m.degenerate.push({ verts, data, material: materialAt[t] });
                m.source.triangleFace.push(-1);
            } else m.source.triangleFace.push(m.addFace(verts, data, materialAt[t]));
        }
        return m;
    }

    /**
     * Writes the mesh as a geometry for three.js: a vertex for each different corner (a vertex
     * whose loops differ is split), triangles (faces of more corners are fanned), indexed, in
     * groups by material (when there were groups, or are several materials).
     */
    toGeometry(): BufferGeometry {
        const out: { vert: number; data: number[] }[] = [];
        const outIndex = new Map<string, number>();
        const corner = (vert: number, data: number[]) => {
            const key = `${vert}|${data.join(',')}`;
            let i = outIndex.get(key);
            if (i === undefined) {
                i = out.length;
                out.push({ vert, data });
                outIndex.set(key, i);
            }
            return i;
        };
        // triangles by material, each material's in the order made
        const byMaterial = new Map<number, number[]>();
        const add = (material: number, a: number, b: number, c: number) => {
            let list = byMaterial.get(material);
            if (!list) byMaterial.set(material, (list = []));
            list.push(a, b, c);
        };
        this.faceLoops.forEach((loops, f) => {
            const at = (l: number) => corner(this.loopVert[l], this.loopData[l]);
            for (let i = 1; i + 1 < loops.length; i++) add(this.faceMaterial[f], at(loops[0]), at(loops[i]), at(loops[i + 1]));
        });
        for (const d of this.degenerate) add(d.material, corner(d.verts[0], d.data[0]), corner(d.verts[1], d.data[1]), corner(d.verts[2], d.data[2]));

        const geometry = new BufferGeometry();
        geometry.name = this.name;
        geometry.userData = structuredClone(this.userData);
        geometry.morphTargetsRelative = this.morphRelative;
        // (through setComponent, which scales a normalized attribute's values back, as getComponent read them)
        const position = new BufferAttribute(makeArray(this.positionArray, out.length * 3), 3, this.positionNormalized);
        out.forEach((c, i) => {
            for (let k = 0; k < 3; k++) position.setComponent(i, k, this.positions[c.vert * 3 + k]);
        });
        geometry.setAttribute('position', position);
        const write = (layout: AttributeLayout, value: (c: { vert: number; data: number[] }) => number[]) => {
            const attribute = new BufferAttribute(makeArray(layout.array, out.length * layout.itemSize), layout.itemSize, layout.normalized);
            out.forEach((c, i) => {
                const v = value(c);
                for (let k = 0; k < layout.itemSize; k++) attribute.setComponent(i, k, v[layout.offset + k]);
            });
            const morph = /^morph:(.+):(\d+)$/.exec(layout.name);
            if (morph) ((geometry.morphAttributes as Record<string, BufferAttribute[]>)[morph[1]] ??= [])[Number(morph[2])] = attribute;
            else geometry.setAttribute(layout.name, attribute);
        };
        for (const layout of this.vertexLayout) write(layout, (c) => this.vertData[c.vert]);
        for (const layout of this.loopLayout) write(layout, (c) => c.data);

        const materials = [...byMaterial.keys()].sort((a, b) => (a < 0 ? 1 : b < 0 ? -1 : a - b));
        const indices: number[] = [];
        for (const material of materials) {
            const list = byMaterial.get(material)!;
            if (material >= 0 && (this.grouped || materials.length > 1)) geometry.addGroup(indices.length, list.length, material);
            indices.push(...list);
        }
        geometry.setIndex(new BufferAttribute(out.length > 65535 ? new Uint32Array(indices) : new Uint16Array(indices), 1));
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        return geometry;
    }

    /** What the mesh is made of. */
    counts(): MeshCounts {
        let boundaryEdges = 0;
        let nonManifoldEdges = 0;
        for (const loops of this.edgeLoops) {
            if (loops.length === 1) boundaryEdges++;
            else if (loops.length > 2) nonManifoldEdges++;
        }
        return {
            vertices: this.vertexCount, edges: this.edgeCount, faces: this.faceCount, loops: this.loopCount,
            boundaryEdges, nonManifoldEdges, degenerate: this.degenerate.length,
        };
    }

    /** A vertex's position. */
    position(v: number): [number, number, number] {
        return [this.positions[v * 3], this.positions[v * 3 + 1], this.positions[v * 3 + 2]];
    }

    /** A face's vertices, in order. */
    faceVerts(f: number): number[] {
        return this.faceLoops[f].map((l) => this.loopVert[l]);
    }

    /** A face's edges, in order. */
    faceEdges(f: number): number[] {
        return this.faceLoops[f].map((l) => this.loopEdge[l]);
    }

    /** The faces along an edge. */
    edgeFaces(e: number): number[] {
        return this.edgeLoops[e].map((l) => this.loopFace[l]);
    }

    /** The middle of a face (the mean of its corners). */
    faceCenter(f: number): [number, number, number] {
        const verts = this.faceVerts(f);
        const c: [number, number, number] = [0, 0, 0];
        for (const v of verts) for (let k = 0; k < 3; k++) c[k] += this.positions[v * 3 + k];
        return c.map((x) => x / verts.length) as [number, number, number];
    }

    /* ── selection ────────────────────────────────────────────── */

    /** The elements the mode picks: vertices, edges or faces. */
    selected(mode: SelectMode = this.mode): Set<number> {
        return mode === 'vertex' ? this.selectedVerts : mode === 'edge' ? this.selectedEdges : this.selectedFaces;
    }

    /** How many elements the mode picks from. */
    elementCount(mode: SelectMode = this.mode): number {
        return mode === 'vertex' ? this.vertexCount : mode === 'edge' ? this.edgeCount : this.faceCount;
    }

    /**
     * Picks by vertex, edge or face. As in Blender, what's selected carries over: going to edges
     * keeps the edges whose two ends are selected, going to faces the faces whose corners all are.
     */
    setMode(mode: SelectMode): void {
        this.mode = mode;
        this.flush();
    }

    /**
     * Selects (or, with `on` false, deselects) elements of the mode, then brings the other kinds
     * in line: the vertices of what's selected are, and so are the edges and faces they close.
     */
    select(elements: Iterable<number>, on = true, mode: SelectMode = this.mode): void {
        const set = this.selected(mode);
        for (const i of elements) {
            if (on) set.add(i);
            else set.delete(i);
        }
        if (mode !== this.mode) this.mode = mode;
        this.flush();
    }

    /** Selects only these elements of the mode. */
    selectOnly(elements: Iterable<number>): void {
        this.clearSelection();
        this.select(elements);
    }

    /** Whether an element of the mode is selected. */
    isSelected(i: number, mode: SelectMode = this.mode): boolean {
        return this.selected(mode).has(i);
    }

    selectAll(): void {
        this.select(range(this.elementCount()));
    }

    clearSelection(): void {
        this.selectedVerts.clear();
        this.selectedEdges.clear();
        this.selectedFaces.clear();
    }

    /** Selects what isn't, of the mode, and deselects what is. */
    invertSelection(): void {
        const now = this.selected();
        const flipped = range(this.elementCount()).filter((i) => !now.has(i));
        this.clearSelection();
        this.select(flipped);
    }

    /** Adds everything joined by edges to what's selected (Ctrl+L in Blender). */
    selectLinked(): void {
        const seen = new Set<number>(this.selectedVerts);
        const todo = [...seen];
        while (todo.length) {
            const v = todo.pop()!;
            for (const e of this.vertEdges[v]) {
                const [a, b] = this.edgeVerts[e];
                const other = a === v ? b : a;
                if (!seen.has(other)) { seen.add(other); todo.push(other); }
            }
        }
        // the parts are selected whole, whatever the mode
        for (const v of seen) this.selectedVerts.add(v);
        this.flush('vertex');
    }

    /** The selection, for undo. */
    selection(): MeshSelection {
        return { mode: this.mode, verts: [...this.selectedVerts], edges: [...this.selectedEdges], faces: [...this.selectedFaces] };
    }

    /** Puts a selection back as it was. */
    setSelection(s: MeshSelection): void {
        this.mode = s.mode;
        this.clearSelection();
        for (const v of s.verts) this.selectedVerts.add(v);
        for (const e of s.edges) this.selectedEdges.add(e);
        for (const f of s.faces) this.selectedFaces.add(f);
    }

    /** Brings the other kinds in line with the elements of `from` (default: the mode). */
    private flush(from: SelectMode = this.mode): void {
        const verts = this.selectedVerts;
        const edges = this.selectedEdges;
        const faces = this.selectedFaces;
        if (from === 'face') {
            const keep = [...faces];
            this.clearSelection();
            for (const f of keep) {
                faces.add(f);
                for (const l of this.faceLoops[f]) { verts.add(this.loopVert[l]); edges.add(this.loopEdge[l]); }
            }
            return;
        }
        if (from === 'edge') {
            const keep = [...edges];
            this.clearSelection();
            for (const e of keep) { edges.add(e); verts.add(this.edgeVerts[e][0]); verts.add(this.edgeVerts[e][1]); }
            for (let f = 0; f < this.faceCount; f++) if (this.faceEdges(f).every((x) => edges.has(x))) faces.add(f);
            return;
        }
        edges.clear();
        faces.clear();
        this.edgeVerts.forEach(([a, b], e) => { if (verts.has(a) && verts.has(b)) edges.add(e); });
        for (let f = 0; f < this.faceCount; f++) if (this.faceVerts(f).every((v) => verts.has(v))) faces.add(f);
    }
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function arrayName(array: ArrayLike<number>): AttributeLayout['array'] {
    const name = (array as object).constructor.name;
    return (['Float32Array', 'Float64Array', 'Uint8Array', 'Uint16Array', 'Uint32Array', 'Int8Array', 'Int16Array', 'Int32Array'] as const).find((n) => n === name) ?? 'Float32Array';
}

function makeArray(name: AttributeLayout['array'], length: number): TypedArray {
    const types = { Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array };
    return new types[name](length);
}
