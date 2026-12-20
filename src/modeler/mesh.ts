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

/** How an edit mesh's elements are found in a geometry: see {@link EditMesh.source}. @category Modeler */
export interface MeshSource {
    vertices: number[][];
    triangleFace: number[];
}

/** A face to build: its vertices in order, each corner's loop data, its material. @category Modeler */
export interface FaceSpec {
    verts: number[];
    data: number[][];
    material: number;
    /** selected in the mesh built */
    selected?: boolean;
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
     * Links to the geometry the mesh was last read from ({@link fromGeometry}) or written as
     * ({@link toGeometry}): for each vertex, the geometry's vertices it is (one, or several where
     * it's split), and for each of the geometry's triangles, its face (-1 for a degenerate one).
     * Empty after an edit that changes the elements, until the mesh is written again.
     */
    source: MeshSource = { vertices: [], triangleFace: [] };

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
                m.source.vertices.push([]);
            }
            m.source.vertices[v].push(i);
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
        const byMaterial = new Map<number, { index: number[]; faces: number[] }>();
        const add = (material: number, face: number, a: number, b: number, c: number) => {
            let list = byMaterial.get(material);
            if (!list) byMaterial.set(material, (list = { index: [], faces: [] }));
            list.index.push(a, b, c);
            list.faces.push(face);
        };
        this.faceLoops.forEach((loops, f) => {
            const at = (l: number) => corner(this.loopVert[l], this.loopData[l]);
            for (let i = 1; i + 1 < loops.length; i++) add(this.faceMaterial[f], f, at(loops[0]), at(loops[i]), at(loops[i + 1]));
        });
        for (const d of this.degenerate) add(d.material, -1, corner(d.verts[0], d.data[0]), corner(d.verts[1], d.data[1]), corner(d.verts[2], d.data[2]));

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
        const triangleFace: number[] = [];
        for (const material of materials) {
            const list = byMaterial.get(material)!;
            if (material >= 0 && (this.grouped || materials.length > 1)) geometry.addGroup(indices.length, list.index.length, material);
            for (const i of list.index) indices.push(i);
            for (const f of list.faces) triangleFace.push(f);
        }
        const vertices: number[][] = Array.from({ length: this.vertexCount }, () => []);
        out.forEach((c, i) => vertices[c.vert].push(i));
        this.source = { vertices, triangleFace };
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

    /** A face's normal (Newell's method, so an n-gon that isn't flat gets a fair one), unit length or zero. */
    faceNormal(f: number): [number, number, number] {
        const verts = this.faceVerts(f);
        const p = this.positions;
        let x = 0, y = 0, z = 0;
        for (let i = 0; i < verts.length; i++) {
            const a = verts[i] * 3, b = verts[(i + 1) % verts.length] * 3;
            x += (p[a + 1] - p[b + 1]) * (p[a + 2] + p[b + 2]);
            y += (p[a + 2] - p[b + 2]) * (p[a] + p[b]);
            z += (p[a] - p[b]) * (p[a + 1] + p[b + 1]);
        }
        const len = Math.hypot(x, y, z);
        return len ? [x / len, y / len, z / len] : [0, 0, 0];
    }

    /** The loops at a vertex: one per corner of a face on it. */
    vertLoops(v: number): number[] {
        const out: number[] = [];
        for (const e of this.vertEdges[v]) for (const l of this.edgeLoops[e]) if (this.loopVert[l] === v) out.push(l);
        return out;
    }

    /* ── editing ──────────────────────────────────────────────── */

    /** A copy: its elements, data, layouts, selection and links. */
    clone(): EditMesh {
        const m = new EditMesh();
        m.copyFrom(this);
        return m;
    }

    /** Becomes a copy of another edit mesh (for undo, and for edits that build a new one). */
    copyFrom(o: EditMesh): void {
        const flat = <T>(to: T[], from: readonly T[]) => { to.length = 0; for (const x of from) to.push(x); };
        const deep = <T>(to: T[][], from: readonly T[][]) => { to.length = 0; for (const x of from) to.push([...x]); };
        flat(this.positions, o.positions);
        deep(this.vertData, o.vertData);
        deep(this.vertEdges, o.vertEdges);
        this.edgeVerts.length = 0;
        for (const [a, b] of o.edgeVerts) this.edgeVerts.push([a, b]);
        deep(this.edgeLoops, o.edgeLoops);
        deep(this.faceLoops, o.faceLoops);
        flat(this.faceMaterial, o.faceMaterial);
        flat(this.loopVert, o.loopVert);
        flat(this.loopEdge, o.loopEdge);
        flat(this.loopFace, o.loopFace);
        deep(this.loopData, o.loopData);
        this.vertexLayout = o.vertexLayout.map((l) => ({ ...l }));
        this.loopLayout = o.loopLayout.map((l) => ({ ...l }));
        this.morphRelative = o.morphRelative;
        this.grouped = o.grouped;
        this.degenerate.length = 0;
        for (const d of o.degenerate) this.degenerate.push({ verts: [...d.verts], data: d.data.map((x) => [...x]), material: d.material });
        this.positionArray = o.positionArray;
        this.positionNormalized = o.positionNormalized;
        this.name = o.name;
        this.userData = structuredClone(o.userData);
        this.source = { vertices: o.source.vertices.map((x) => [...x]), triangleFace: [...o.source.triangleFace] };
        this.setSelection(o.selection());
        this.edgeIndex.clear();
        this.edgeVerts.forEach(([a, b], e) => this.edgeIndex.set(`${a},${b}`, e));
    }

    /**
     * Builds the mesh again from a list of faces over its vertices (as they are numbered now).
     * Vertices no face (and no degenerate triangle) uses go, the others keep their position, data
     * and selection; a face's repeated corners are joined, and a face left with fewer than three
     * corners (or one through a vertex twice) goes. The selection is kept, as the mode has it.
     * Returns where each vertex kept is now.
     */
    rebuild(faces: FaceSpec[], degenerate = this.degenerate): Map<number, number> {
        const n = new EditMesh();
        n.vertexLayout = this.vertexLayout;
        n.loopLayout = this.loopLayout;
        n.morphRelative = this.morphRelative;
        n.grouped = this.grouped;
        n.positionArray = this.positionArray;
        n.positionNormalized = this.positionNormalized;
        n.name = this.name;
        n.userData = this.userData;
        n.mode = this.mode;
        const map = new Map<number, number>();
        const vert = (v: number) => {
            let to = map.get(v);
            if (to === undefined) {
                const [x, y, z] = this.position(v);
                to = n.addVertex(x, y, z, [...this.vertData[v]]);
                map.set(v, to);
                if (this.selectedVerts.has(v)) n.selectedVerts.add(to);
            }
            return to;
        };
        const selectedFaces: number[] = [];
        for (const face of faces) {
            // join repeated corners (next to each other, around the face)
            const verts: number[] = [];
            const data: number[][] = [];
            face.verts.forEach((v, i) => {
                if (verts.length && verts[verts.length - 1] === v) return;
                verts.push(v);
                data.push(face.data[i] ?? []);
            });
            while (verts.length > 1 && verts[0] === verts[verts.length - 1]) { verts.pop(); data.pop(); }
            if (verts.length < 3 || new Set(verts).size !== verts.length) continue;
            const f = n.addFace(verts.map(vert), data, face.material);
            if (face.selected) selectedFaces.push(f);
        }
        for (const d of degenerate) {
            if (d.verts.some((v) => v >= this.vertexCount)) continue;
            n.degenerate.push({ verts: d.verts.map(vert) as [number, number, number], data: d.data, material: d.material });
        }
        // the selection, as the mode has it
        const edges = [...this.selectedEdges].map((e) => this.edgeVerts[e]);
        this.copyFrom(n);
        this.source = { vertices: [], triangleFace: [] };
        this.mode = n.mode;
        if (this.mode === 'face') {
            this.clearSelection();
            this.select(selectedFaces, true, 'face');
        } else if (this.mode === 'edge') {
            const keep = edges.map(([a, b]) => map.has(a) && map.has(b) ? this.findEdge(map.get(a)!, map.get(b)!) : undefined).filter((e): e is number => e !== undefined);
            this.clearSelection();
            this.select(keep, true, 'edge');
        } else {
            this.select([...this.selectedVerts], true, 'vertex');
        }
        return map;
    }

    /** Each face as a {@link FaceSpec}, with its selection. */
    faceSpecs(): FaceSpec[] {
        return this.faceLoops.map((loops, f) => ({
            verts: loops.map((l) => this.loopVert[l]),
            data: loops.map((l) => [...this.loopData[l]]),
            material: this.faceMaterial[f],
            selected: this.selectedFaces.has(f),
        }));
    }

    /**
     * Deletes what's selected, as the mode picks: selected vertices (and the faces on them),
     * edges (and their faces) or faces. Vertices and edges no face is left on go too. Returns how
     * many faces went.
     */
    deleteSelected(mode: SelectMode = this.mode): number {
        const gone = new Set<number>();
        for (let f = 0; f < this.faceCount; f++) {
            const hit = mode === 'face' ? this.selectedFaces.has(f)
                : mode === 'edge' ? this.faceEdges(f).some((e) => this.selectedEdges.has(e))
                : this.faceVerts(f).some((v) => this.selectedVerts.has(v));
            if (hit) gone.add(f);
        }
        const degenerate = mode === 'vertex' ? this.degenerate.filter((d) => !d.verts.some((v) => this.selectedVerts.has(v))) : this.degenerate;
        this.clearSelection();
        this.rebuild(this.faceSpecs().filter((_, f) => !gone.has(f)), degenerate);
        return gone.size;
    }

    /**
     * Joins vertices: each one in `into` becomes the vertex it maps to. Faces lose the corners
     * that end up on one vertex; faces left with fewer than three go.
     */
    mergeVerts(into: Map<number, number>): void {
        const to = (v: number) => into.get(v) ?? v;
        const specs = this.faceSpecs().map((s) => ({ ...s, verts: s.verts.map(to) }));
        const degenerate = this.degenerate.map((d) => ({ ...d, verts: d.verts.map(to) as [number, number, number] }));
        for (const [from, target] of into) if (this.selectedVerts.has(from)) this.selectedVerts.add(target);
        this.rebuild(specs, degenerate);
    }

    /** Joins the selected vertices into one, at their middle. Returns how many went. */
    mergeAtCenter(): number {
        const verts = [...this.selectedVerts];
        if (verts.length < 2) return 0;
        const c = [0, 0, 0];
        for (const v of verts) for (let k = 0; k < 3; k++) c[k] += this.positions[v * 3 + k] / verts.length;
        const [target] = verts;
        for (let k = 0; k < 3; k++) this.positions[target * 3 + k] = c[k];
        this.mergeVerts(new Map(verts.slice(1).map((v) => [v, target])));
        return verts.length - 1;
    }

    /** Joins the selected vertices closer than `distance` to each other. Returns how many went. */
    mergeByDistance(distance = 1e-4): number {
        const verts = [...this.selectedVerts];
        const cell = Math.max(distance, 1e-9);
        const grid = new Map<string, number[]>();
        const into = new Map<number, number>();
        const keyOf = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
        for (const v of verts) {
            const [x, y, z] = this.position(v);
            let found: number | undefined;
            for (let dx = -1; dx <= 1 && found === undefined; dx++) for (let dy = -1; dy <= 1 && found === undefined; dy++) for (let dz = -1; dz <= 1 && found === undefined; dz++) {
                for (const w of grid.get(keyOf(x + dx * cell, y + dy * cell, z + dz * cell)) ?? []) {
                    const [a, b, c] = this.position(w);
                    if (Math.hypot(a - x, b - y, c - z) <= distance) { found = w; break; }
                }
            }
            if (found !== undefined) { into.set(v, found); continue; }
            const k = keyOf(x, y, z);
            (grid.get(k) ?? grid.set(k, []).get(k)!).push(v);
        }
        if (into.size) this.mergeVerts(into);
        return into.size;
    }

    /**
     * Joins pairs of selected triangles into quads, as Blender's Tris to Quads: across an edge
     * that isn't a seam (the corners on it are the same on both sides), the two of one material,
     * nearly flat (under `maxAngle` degrees between them) and making a convex quad. The pairs
     * closest to a flat square go first. Returns how many quads were made.
     */
    trisToQuads(maxAngle = 40): number {
        const cos = Math.cos((maxAngle * Math.PI) / 180);
        const tri = (f: number) => this.faceLoops[f].length === 3 && this.selectedFaces.has(f);
        const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 1e-6);
        const candidates: { score: number; a: number; b: number; quad: FaceSpec }[] = [];
        this.edgeLoops.forEach((loops, e) => {
            if (loops.length !== 2) return;
            const [la, lb] = loops;
            const fa = this.loopFace[la], fb = this.loopFace[lb];
            if (fa === fb || !tri(fa) || !tri(fb) || this.faceMaterial[fa] !== this.faceMaterial[fb]) return;
            // la runs v0 → v1 in fa; lb runs v1 → v0 in fb (else the faces face opposite ways)
            const v0 = this.loopVert[la];
            if (this.loopVert[lb] === v0) return;
            const next = (l: number) => { const ls = this.faceLoops[this.loopFace[l]]; return ls[(ls.indexOf(l) + 1) % ls.length]; };
            const la1 = next(la), la2 = next(la1); // v1, c in fa
            const lb1 = next(lb), lb2 = next(lb1); // v0, d in fb
            if (!same(this.loopData[la], this.loopData[lb1]) || !same(this.loopData[la1], this.loopData[lb])) return;
            const na = this.faceNormal(fa), nb = this.faceNormal(fb);
            const dot = na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2];
            if (dot < cos) return;
            // the quad v0, d, v1, c: convex if its diagonals cross
            const quadLoops = [la, lb2, la1, la2];
            const p = quadLoops.map((l) => this.position(this.loopVert[l]));
            const n = [na[0] + nb[0], na[1] + nb[1], na[2] + nb[2]];
            const turn = (i: number) => {
                const a = p[i], b = p[(i + 1) % 4], c = p[(i + 2) % 4];
                const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
                return (u[1] * w[2] - u[2] * w[1]) * n[0] + (u[2] * w[0] - u[0] * w[2]) * n[1] + (u[0] * w[1] - u[1] * w[0]) * n[2];
            };
            if (![0, 1, 2, 3].every((i) => turn(i) > 0)) return;
            // how far from a flat square: its bend, and its corners' distance from right angles
            let corners = 0;
            for (let i = 0; i < 4; i++) {
                const a = p[(i + 3) % 4], b = p[i], c = p[(i + 1) % 4];
                const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], w = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
                corners += Math.abs((u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w) || 1));
            }
            candidates.push({
                score: (1 - dot) + corners / 4, a: fa, b: fb,
                quad: { verts: quadLoops.map((l) => this.loopVert[l]), data: quadLoops.map((l) => [...this.loopData[l]]), material: this.faceMaterial[fa], selected: true },
            });
        });
        candidates.sort((x, y) => x.score - y.score);
        const used = new Set<number>();
        const quads: FaceSpec[] = [];
        for (const c of candidates) {
            if (used.has(c.a) || used.has(c.b)) continue;
            used.add(c.a).add(c.b);
            quads.push(c.quad);
        }
        if (!quads.length) return 0;
        const specs = this.faceSpecs().filter((_, f) => !used.has(f));
        // the quads where their first triangle was, so the faces stay in about the same order
        this.rebuild([...specs, ...quads]);
        return quads.length;
    }

    /**
     * The edges around the selected faces' region: each as the loop running along it in the
     * region's face (so its direction is the face's), where the edge has no other selected face.
     */
    private regionBoundary(faces: Set<number>): number[] {
        const out: number[] = [];
        for (const f of faces) for (const l of this.faceLoops[f]) {
            const inRegion = this.edgeLoops[this.loopEdge[l]].filter((x) => faces.has(this.loopFace[x])).length;
            if (inRegion === 1) out.push(l);
        }
        return out;
    }

    /** the vertex at the end of a loop's edge (the next corner's) */
    private loopNext(l: number): number {
        const ls = this.faceLoops[this.loopFace[l]];
        return this.loopVert[ls[(ls.indexOf(l) + 1) % ls.length]];
    }

    /** a loop's data with its normal cleared (a new face's corner: worked out once it has a shape) */
    private flatData(l: number): number[] {
        const d = [...this.loopData[l]];
        const n = this.loopLayout.find((x) => x.name === 'normal' && x.itemSize === 3);
        if (n) d.fill(0, n.offset, n.offset + 3);
        return d;
    }

    /**
     * Copies the selected faces' region off the mesh and joins it back with a wall along its
     * edge, as Blender's extrude: the copy is where the region was (move it after). Returns the
     * copy's vertices (selected now) and the region's normal, or null with no faces selected.
     */
    extrudeFaces(): { verts: number[]; normal: [number, number, number] } | null {
        const faces = new Set(this.selectedFaces);
        if (!faces.size) return null;
        const normal = [0, 0, 0];
        for (const f of faces) this.faceNormal(f).forEach((x, k) => (normal[k] += x));
        const len = Math.hypot(...normal) || 1;
        const boundary = this.regionBoundary(faces);
        const copy = new Map<number, number>();
        const dup = (v: number) => {
            let c = copy.get(v);
            if (c === undefined) {
                const [x, y, z] = this.position(v);
                copy.set(v, (c = this.addVertex(x, y, z, [...this.vertData[v]])));
            }
            return c;
        };
        const specs = this.faceSpecs().map((s, f) => (faces.has(f) ? { ...s, verts: s.verts.map(dup) } : { ...s, selected: false }));
        for (const l of boundary) {
            const a = this.loopVert[l], b = this.loopNext(l);
            const ls = this.faceLoops[this.loopFace[l]];
            const lb = ls[(ls.indexOf(l) + 1) % ls.length];
            specs.push({ verts: [a, b, dup(b), dup(a)], data: [this.flatData(l), this.flatData(lb), this.flatData(lb), this.flatData(l)], material: this.faceMaterial[this.loopFace[l]], selected: false });
        }
        const made = [...copy.values()];
        const map = this.rebuild(specs);
        const verts = made.map((v) => map.get(v)!).filter((v) => v !== undefined);
        this.selectRegion(verts);
        return { verts, normal: normal.map((x) => x / len) as [number, number, number] };
    }

    /**
     * Extrudes the selected edges (those on no selected face) into a strip of quads, as Blender
     * does: the new edges are where the old ones were (move them after). Returns the new
     * vertices (selected now), or null with no edges selected.
     */
    extrudeEdges(): { verts: number[] } | null {
        const edges = [...this.selectedEdges];
        if (!edges.length) return null;
        const copy = new Map<number, number>();
        const dup = (v: number) => {
            let c = copy.get(v);
            if (c === undefined) {
                const [x, y, z] = this.position(v);
                copy.set(v, (c = this.addVertex(x, y, z, [...this.vertData[v]])));
            }
            return c;
        };
        const specs = this.faceSpecs().map((s) => ({ ...s, selected: false }));
        for (const e of edges) {
            // the strip runs against a face on the edge, so it faces the same way
            const l = this.edgeLoops[e][0];
            if (l === undefined) continue;
            const a = this.loopVert[l], b = this.loopNext(l);
            const ls = this.faceLoops[this.loopFace[l]];
            const lb = ls[(ls.indexOf(l) + 1) % ls.length];
            specs.push({ verts: [b, a, dup(a), dup(b)], data: [this.flatData(lb), this.flatData(l), this.flatData(l), this.flatData(lb)], material: this.faceMaterial[this.loopFace[l]], selected: false });
        }
        const made = [...copy.values()];
        const map = this.rebuild(specs);
        const verts = made.map((v) => map.get(v)!).filter((v) => v !== undefined);
        this.selectRegion(verts);
        return { verts };
    }

    /**
     * Insets the selected faces' region, as Blender's inset: a rim of quads inside its edge, the
     * region's corners on that edge made again inside it. Starts with no thickness: returns the
     * new corners (selected now, with the region) with which way each moves in, per metre, so
     * that the rim is the same width all round.
     */
    insetFaces(): { verts: number[]; from: [number, number, number][]; dirs: [number, number, number][] } | null {
        const faces = new Set(this.selectedFaces);
        if (!faces.size) return null;
        const boundary = this.regionBoundary(faces);
        if (!boundary.length) return null;
        // which way is in, at each corner on the edge: the mean of its two edges' inward sides
        const inward = new Map<number, number[][]>();
        for (const l of boundary) {
            const a = this.loopVert[l], b = this.loopNext(l);
            const n = this.faceNormal(this.loopFace[l]);
            const pa = this.position(a), pb = this.position(b);
            const d = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
            const len = Math.hypot(...d) || 1;
            // n × d: the face's inside, to the left of its edge
            const i = [(n[1] * d[2] - n[2] * d[1]) / len, (n[2] * d[0] - n[0] * d[2]) / len, (n[0] * d[1] - n[1] * d[0]) / len];
            for (const v of [a, b]) (inward.get(v) ?? inward.set(v, []).get(v)!).push(i);
        }
        const copy = new Map<number, number>();
        for (const v of inward.keys()) {
            const [x, y, z] = this.position(v);
            copy.set(v, this.addVertex(x, y, z, [...this.vertData[v]]));
        }
        const dup = (v: number) => copy.get(v) ?? v;
        const specs = this.faceSpecs().map((s, f) => (faces.has(f) ? { ...s, verts: s.verts.map(dup) } : { ...s, selected: false }));
        for (const l of boundary) {
            const a = this.loopVert[l], b = this.loopNext(l);
            const ls = this.faceLoops[this.loopFace[l]];
            const lb = ls[(ls.indexOf(l) + 1) % ls.length];
            specs.push({ verts: [a, b, dup(b), dup(a)], data: [this.flatData(l), this.flatData(lb), this.flatData(lb), this.flatData(l)], material: this.faceMaterial[this.loopFace[l]], selected: false });
        }
        const order = [...copy.entries()];
        const regionVerts = new Set<number>();
        for (const f of faces) for (const v of this.faceVerts(f)) regionVerts.add(dup(v));
        const map = this.rebuild(specs);
        const verts: number[] = [], from: [number, number, number][] = [], dirs: [number, number, number][] = [];
        for (const [orig, made] of order) {
            const v = map.get(made);
            if (v === undefined) continue;
            const sides = inward.get(orig)!;
            const sum = [0, 0, 0];
            for (const i of sides) for (let k = 0; k < 3; k++) sum[k] += i[k];
            const len = Math.hypot(...sum) || 1;
            const dir = sum.map((x) => x / len);
            // farther at a corner, so each side's rim is as wide: 1 / cos of half the turn
            const along = Math.max(0.2, sides[0][0] * dir[0] + sides[0][1] * dir[1] + sides[0][2] * dir[2]);
            verts.push(v);
            from.push(this.position(v));
            dirs.push(dir.map((x) => x / along) as [number, number, number]);
        }
        // the region (now inside the rim) stays selected
        this.selectRegion([...regionVerts].map((v) => map.get(v)!).filter((v) => v !== undefined));
        return { verts, from, dirs };
    }

    /** selects these vertices (and what they close), as the mode shows it */
    private selectRegion(verts: number[]): void {
        const mode = this.mode;
        this.clearSelection();
        this.select(verts, true, 'vertex');
        if (mode !== 'vertex') {
            // keep only what the mode would pick, flushed from it
            const picked = [...this.selected(mode)];
            this.clearSelection();
            this.select(picked, true, mode);
        }
    }

    /**
     * Works out the normals again at these vertices (after moving them), keeping which corners
     * are smooth together: corners at a vertex that had the same normal share the new one, the
     * mean of their faces' normals by their angle at the vertex. Corners with other normals (a
     * hard edge) keep apart. Nothing happens without a `normal` attribute.
     */
    recomputeNormals(verts: Iterable<number>): void {
        const layout = this.loopLayout.find((l) => l.name === 'normal' && l.itemSize === 3);
        if (!layout) return;
        const o = layout.offset;
        const faceNormals = new Map<number, [number, number, number]>();
        const normalOf = (f: number) => faceNormals.get(f) ?? faceNormals.set(f, this.faceNormal(f)).get(f)!;
        // the vertices whose corners' faces changed: the moved ones and those around them
        const touched = new Set<number>();
        for (const v of verts) {
            touched.add(v);
            for (const e of this.vertEdges[v]) { touched.add(this.edgeVerts[e][0]); touched.add(this.edgeVerts[e][1]); }
        }
        const updates: [number, number[]][] = [];
        for (const v of touched) {
            const loops = this.vertLoops(v);
            const groups: number[][] = [];
            for (const l of loops) {
                const n = this.loopData[l].slice(o, o + 3);
                // a corner with no normal yet (a face just made) is flat: on its own
                if (n.every((x) => x === 0)) { groups.push([l]); continue; }
                const g = groups.find((g) => this.loopData[g[0]].slice(o, o + 3).every((x, i) => Math.abs(x - n[i]) < 1e-4));
                if (g) g.push(l); else groups.push([l]);
            }
            for (const g of groups) {
                const sum = [0, 0, 0];
                for (const l of g) {
                    const f = this.loopFace[l];
                    const ls = this.faceLoops[f];
                    const i = ls.indexOf(l);
                    const prev = this.position(this.loopVert[ls[(i + ls.length - 1) % ls.length]]);
                    const next = this.position(this.loopVert[ls[(i + 1) % ls.length]]);
                    const at = this.position(v);
                    const u = [prev[0] - at[0], prev[1] - at[1], prev[2] - at[2]], w = [next[0] - at[0], next[1] - at[1], next[2] - at[2]];
                    const angle = Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w) || 1))));
                    const n = normalOf(f);
                    for (let k = 0; k < 3; k++) sum[k] += n[k] * angle;
                }
                const len = Math.hypot(...sum);
                if (!len) continue;
                for (const l of g) updates.push([l, sum.map((x) => x / len)]);
            }
        }
        for (const [l, n] of updates) for (let k = 0; k < 3; k++) this.loopData[l][o + k] = n[k];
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
