import { BufferAttribute, BufferGeometry, Matrix3, Matrix4, Vector3, type TypedArray } from 'three';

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
    /** the corners (loops) selected in the UV view */
    uv?: number[];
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
/** where a geometry keeps its edit mesh's seams (pairs of its vertices) */
const SEAMS = 'modelerSeams';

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
    /** the edges marked as UV seams: unwrapping cuts the mesh open along them */
    readonly seams = new Set<number>();
    /** the corners (loops) selected in the UV view: its selection, apart from the mesh's */
    readonly uvSelected = new Set<number>();
    /** the corners pinned in the UV view: unwrapping keeps them where they are */
    readonly uvPinned = new Set<number>();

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
        // the seams, kept as pairs of the geometry's vertices
        const seams = m.userData[SEAMS];
        delete m.userData[SEAMS];
        if (Array.isArray(seams)) {
            for (let i = 0; i + 1 < seams.length; i += 2) {
                const [a, b] = [seams[i], seams[i + 1]];
                const e = a < count && b < count ? m.findEdge(vertOf[a], vertOf[b]) : undefined;
                if (e !== undefined) m.seams.add(e);
            }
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
        if (this.seams.size) geometry.userData[SEAMS] = [...this.seams].flatMap((e) => this.edgeVerts[e].map((v) => vertices[v][0] ?? 0));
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

    /**
     * Adds another edit mesh's vertices and faces (a primitive added in edit mode), placed by
     * `matrix`, and selects them alone; returns the new vertices. Corner data goes across by
     * name (normals turned with the matrix); what the other mesh lacks is 0 (a colour, white).
     * This mesh must have no vertex attributes beyond positions (skin weights, shape keys).
     */
    append(other: EditMesh, matrix?: Matrix4): number[] {
        if (this.vertexLayout.length) throw new Error('append needs a mesh with no skin weights or shape keys');
        const p = new Vector3();
        const verts = Array.from({ length: other.vertexCount }, (_, v) => {
            p.fromArray(other.positions, v * 3);
            if (matrix) p.applyMatrix4(matrix);
            return this.addVertex(p.x, p.y, p.z);
        });
        const turn = matrix ? new Matrix3().getNormalMatrix(matrix) : null;
        const width = this.loopLayout.reduce((n, l) => n + l.itemSize, 0);
        const data = (l: number) => {
            const out = new Array<number>(width).fill(0);
            for (const to of this.loopLayout) {
                const from = other.loopLayout.find((x) => x.name === to.name && x.itemSize === to.itemSize);
                for (let k = 0; k < to.itemSize; k++) out[to.offset + k] = from ? other.loopData[l][from.offset + k] : to.name.startsWith('color') ? 1 : 0;
                if (from && to.name === 'normal' && turn) {
                    p.fromArray(out, to.offset).applyMatrix3(turn);
                    if (p.lengthSq()) p.normalize();
                    p.toArray(out, to.offset);
                }
            }
            return out;
        };
        // a mirroring matrix turns the faces inside out: go round them the other way
        const flip = !!matrix && matrix.determinant() < 0;
        for (let f = 0; f < other.faceCount; f++) {
            const loops = flip ? [...other.faceLoops[f]].reverse() : other.faceLoops[f];
            this.addFace(loops.map((l) => verts[other.loopVert[l]]), loops.map(data), other.faceMaterial[f]);
        }
        this.source = { vertices: [], triangleFace: [] };
        this.selectRegion(verts);
        return verts;
    }

    /**
     * Mirrors the mesh across a plane through its origin (as applying Blender's Mirror
     * modifier): adds a mirrored copy, and with `merge`, joins each vertex within `distance` of the
     * plane with its copy, on the plane. Faces that lie in the plane aren't doubled. The selection
     * is cleared. Needs no skin weights or shape keys, as {@link append}.
     */
    mirror(axis: 0 | 1 | 2, merge = true, distance = 0.001): void {
        const half = this.clone();
        const n = this.vertexCount;
        const scale = [1, 1, 1];
        scale[axis] = -1;
        this.append(half, new Matrix4().makeScale(scale[0], scale[1], scale[2]));
        this.clearSelection();
        if (!merge) return;
        const into = new Map<number, number>();
        for (let v = 0; v < n; v++) {
            if (Math.abs(this.positions[v * 3 + axis]) > distance) continue;
            this.positions[v * 3 + axis] = 0;
            into.set(n + v, v);
        }
        if (!into.size) return;
        const to = (v: number) => into.get(v) ?? v;
        const seen = new Set<string>();
        const specs = this.faceSpecs().map((f) => ({ ...f, verts: f.verts.map(to) })).filter((f) => {
            // a face in the plane comes back as itself, turned over: keep the first
            const key = [...f.verts].sort((a, b) => a - b).join();
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
        const map = this.rebuild(specs);
        // smooth corners at the seam: their normal lies along the plane, so the two halves meet
        // smoothly (a flat face's corners keep its normal)
        const normal = this.loopLayout.find((l) => l.name === 'normal' && l.itemSize === 3);
        if (!normal) return;
        const o = normal.offset;
        for (const v of new Set(into.values())) {
            const at = map.get(v);
            if (at === undefined) continue;
            for (const l of this.vertLoops(at)) {
                const d = this.loopData[l];
                const f = this.faceNormal(this.loopFace[l]);
                if (Math.abs(d[o] * f[0] + d[o + 1] * f[1] + d[o + 2] * f[2] - 1) < 1e-5) continue;
                d[o + axis] = 0;
                const len = Math.hypot(d[o], d[o + 1], d[o + 2]);
                if (len > 1e-9) for (let k = 0; k < 3; k++) d[o + k] /= len;
            }
        }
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
        this.seams.clear();
        for (const e of o.seams) this.seams.add(e);
        this.uvPinned.clear();
        for (const l of o.uvPinned) this.uvPinned.add(l);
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
        const seams = [...this.seams].map((e) => this.edgeVerts[e]);
        // UV corners selected and pinned: found again by their vertex and UV
        const uv = this.loopLayout.find((l) => l.name === 'uv' && l.itemSize === 2)?.offset;
        const cornerKey = (m: EditMesh, l: number, v: number) => `${v}|${m.loopData[l][uv!]},${m.loopData[l][uv! + 1]}`;
        const keys = (set: Set<number>) => new Set(uv === undefined ? [] : [...set].filter((l) => map.has(this.loopVert[l])).map((l) => cornerKey(this, l, map.get(this.loopVert[l])!)));
        const [uvSelected, uvPinned] = [keys(this.uvSelected), keys(this.uvPinned)];
        this.copyFrom(n);
        for (const [a, b] of seams) {
            const e = map.has(a) && map.has(b) ? this.findEdge(map.get(a)!, map.get(b)!) : undefined;
            if (e !== undefined) this.seams.add(e);
        }
        if (uvSelected.size || uvPinned.size) {
            for (let l = 0; l < this.loopCount; l++) {
                const key = cornerKey(this, l, this.loopVert[l]);
                if (uvSelected.has(key)) this.uvSelected.add(l);
                if (uvPinned.has(key)) this.uvPinned.add(l);
            }
        }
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

    /**
     * The ring of edges across quads from an edge, as Blender's loop cut finds it: from each face
     * on the edge, while it's a quad, on to the edge opposite. Stops at a face that isn't a quad,
     * at an open edge, or back at the start (a closed ring). The faces crossed are in order.
     */
    edgeRing(start: number): { edges: number[]; faces: number[]; closed: boolean } {
        const opposite = (l: number) => {
            const ls = this.faceLoops[this.loopFace[l]];
            return ls[(ls.indexOf(l) + 2) % 4];
        };
        const walk = (from: number, firstLoop: number | undefined) => {
            const edges: number[] = [];
            const faces: number[] = [];
            let l = firstLoop;
            const seen = new Set<number>([from]);
            while (l !== undefined && this.faceLoops[this.loopFace[l]].length === 4) {
                faces.push(this.loopFace[l]);
                const o = opposite(l);
                const e = this.loopEdge[o];
                if (seen.has(e)) return { edges, faces, closed: e === from };
                seen.add(e);
                edges.push(e);
                // on through the edge's other face
                l = this.edgeLoops[e].length === 2 ? this.edgeLoops[e].find((x) => x !== o) : undefined;
            }
            return { edges, faces, closed: false };
        };
        const [l0, l1] = this.edgeLoops[start];
        const ahead = walk(start, l0);
        if (ahead.closed) return { edges: [start, ...ahead.edges], faces: ahead.faces, closed: true };
        const back = this.edgeLoops[start].length === 2 ? walk(start, l1) : { edges: [], faces: [], closed: false };
        return { edges: [...back.edges.reverse(), start, ...ahead.edges], faces: [...back.faces.reverse(), ...ahead.faces], closed: false };
    }

    /** Where {@link loopCut} would cut: line segments (x, y, z pairs) across the ring's quads. */
    loopCutPreview(start: number, cuts = 1): number[] {
        const ring = this.edgeRing(start);
        const ringEdges = new Set(ring.edges);
        const out: number[] = [];
        for (const f of ring.faces) {
            const loops = this.faceLoops[f];
            const i = loops.findIndex((l, k) => ringEdges.has(this.loopEdge[l]) && ringEdges.has(this.loopEdge[loops[(k + 2) % 4]]));
            if (i < 0) continue;
            const [a, b, c, d] = [0, 1, 2, 3].map((k) => this.position(this.loopVert[loops[(i + k) % 4]]));
            for (let k = 1; k <= cuts; k++) {
                const t = k / (cuts + 1);
                for (let j = 0; j < 3; j++) out.push(a[j] + (b[j] - a[j]) * t);
                for (let j = 0; j < 3; j++) out.push(d[j] + (c[j] - d[j]) * t);
            }
        }
        return out;
    }

    /**
     * Cuts the quads of an edge's ring (see {@link edgeRing}) with `cuts` evenly spaced loops, as
     * Blender's loop cut. A face at a ring's end that isn't a quad gets the new vertices in its
     * edge, so nothing opens. The new loops are selected; returns their vertices.
     */
    loopCut(start: number, cuts = 1): number[] {
        const ring = this.edgeRing(start);
        if (!ring.faces.length || cuts < 1) return [];
        const ringEdges = new Set(ring.edges);
        // the new points on each ring edge, from its first vertex to its second
        const points = new Map<number, number[]>();
        const lerp = (a: number[], b: number[], t: number) => a.map((x, i) => x + (b[i] - x) * t);
        // skin indices can't be blended: from the nearer end
        const vertexData = (a: number, b: number, t: number) => {
            const out = lerp(this.vertData[a], this.vertData[b], t);
            for (const layout of this.vertexLayout) {
                if (layout.name !== 'skinIndex' && layout.name !== 'skinWeight') continue;
                const from = t < 0.5 ? this.vertData[a] : this.vertData[b];
                for (let k = 0; k < layout.itemSize; k++) out[layout.offset + k] = from[layout.offset + k];
            }
            return out;
        };
        for (const e of ring.edges) {
            const [a, b] = this.edgeVerts[e];
            const pa = this.position(a), pb = this.position(b);
            points.set(e, Array.from({ length: cuts }, (_, i) => {
                const t = (i + 1) / (cuts + 1);
                const p = lerp(pa, pb, t);
                return this.addVertex(p[0], p[1], p[2], vertexData(a, b, t));
            }));
        }
        // the points along a ring edge, from vertex `from`
        const along = (e: number, from: number) => (this.edgeVerts[e][0] === from ? points.get(e)! : [...points.get(e)!].reverse());
        const crossed = new Set(ring.faces);
        const normalLayout = this.loopLayout.find((l) => l.name === 'normal' && l.itemSize === 3);
        const blend = (a: number[], b: number[], t: number) => {
            const d = lerp(a, b, t);
            if (normalLayout) {
                const o = normalLayout.offset;
                const len = Math.hypot(d[o], d[o + 1], d[o + 2]) || 1;
                for (let k = 0; k < 3; k++) d[o + k] /= len;
            }
            return d;
        };
        const specs: FaceSpec[] = [];
        this.faceLoops.forEach((loops, f) => {
            const material = this.faceMaterial[f];
            if (crossed.has(f)) {
                // the quad a b c d, cut across a→b and c→d
                const i = loops.findIndex((l) => ringEdges.has(this.loopEdge[l]) && ringEdges.has(this.loopEdge[loops[(loops.indexOf(l) + 2) % 4]]));
                const [la, lb, lc, ld] = [0, 1, 2, 3].map((k) => loops[(i + k) % 4]);
                const [a, b, c, d] = [la, lb, lc, ld].map((l) => this.loopVert[l]);
                const P = [a, ...along(this.loopEdge[la], a), b];
                const Q = [d, ...along(this.loopEdge[lc], d), c];
                const dA = this.loopData[la], dB = this.loopData[lb], dC = this.loopData[lc], dD = this.loopData[ld];
                for (let k = 0; k <= cuts; k++) {
                    const t0 = k / (cuts + 1), t1 = (k + 1) / (cuts + 1);
                    specs.push({
                        verts: [P[k], P[k + 1], Q[k + 1], Q[k]],
                        data: [blend(dA, dB, t0), blend(dA, dB, t1), blend(dD, dC, t1), blend(dD, dC, t0)],
                        material, selected: false,
                    });
                }
                return;
            }
            // a face at the ring's end: the new points go into its edge
            const verts: number[] = [];
            const data: number[][] = [];
            for (const l of loops) {
                verts.push(this.loopVert[l]);
                data.push([...this.loopData[l]]);
                const e = this.loopEdge[l];
                if (!ringEdges.has(e)) continue;
                const next = loops[(loops.indexOf(l) + 1) % loops.length];
                along(e, this.loopVert[l]).forEach((p, k) => {
                    verts.push(p);
                    data.push(blend(this.loopData[l], this.loopData[next], (k + 1) / (cuts + 1)));
                });
            }
            specs.push({ verts, data, material, selected: false });
        });
        const made = [...points.values()].flat();
        const map = this.rebuild(specs);
        const verts = made.map((v) => map.get(v)).filter((v): v is number => v !== undefined);
        this.selectRegion(verts);
        return verts;
    }

    /**
     * Fills (F): a face across the selected open edges, when they go once round a hole, or
     * through 3 or 4 selected vertices. The face runs against the faces around it, so it faces
     * the same way. Returns the face made (selected now), or why it can't.
     */
    fill(): number | string {
        let ring = this.openLoop([...this.selectedEdges].filter((e) => this.edgeLoops[e].length === 1));
        if (!ring) {
            const verts = [...this.selectedVerts];
            if (verts.length < 3 || verts.length > 4) return 'Select open edges round a hole, or 3 or 4 vertices';
            // round their middle, in the plane they're nearest
            const p = verts.map((v) => this.position(v));
            const c = [0, 1, 2].map((k) => p.reduce((s, q) => s + q[k], 0) / p.length);
            const n = [0, 0, 0];
            for (let i = 0; i < p.length; i++) {
                const a = p[i], b = p[(i + 1) % p.length];
                const u = [a[0] - c[0], a[1] - c[1], a[2] - c[2]], w = [b[0] - c[0], b[1] - c[1], b[2] - c[2]];
                const x = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
                // the same way round, so they add up
                const s = x[0] * n[0] + x[1] * n[1] + x[2] * n[2] < 0 ? -1 : 1;
                for (let k = 0; k < 3; k++) n[k] += s * x[k];
            }
            const len = Math.hypot(...n) || 1;
            const nn = n.map((x) => x / len);
            const ref = [p[0][0] - c[0], p[0][1] - c[1], p[0][2] - c[2]];
            const side = [nn[1] * ref[2] - nn[2] * ref[1], nn[2] * ref[0] - nn[0] * ref[2], nn[0] * ref[1] - nn[1] * ref[0]];
            const angle = (q: number[]) => {
                const d = [q[0] - c[0], q[1] - c[1], q[2] - c[2]];
                return Math.atan2(d[0] * side[0] + d[1] * side[1] + d[2] * side[2], d[0] * ref[0] + d[1] * ref[1] + d[2] * ref[2]);
            };
            ring = verts.map((v, i) => [v, angle(p[i])] as const).sort((a, b) => a[1] - b[1]).map(([v]) => v);
        }
        // the way round: against an edge of a face it shares, if it shares one
        for (let i = 0; i < ring.length; i++) {
            const e = this.findEdge(ring[i], ring[(i + 1) % ring.length]);
            const l = e === undefined ? undefined : this.edgeLoops[e][0];
            if (l === undefined) continue;
            if (this.loopVert[l] === ring[i]) ring.reverse();
            break;
        }
        if (this.faceThrough(ring)) return 'There is a face there already';
        const data = ring.map((v) => {
            const l = this.vertLoops(v)[0];
            return l === undefined ? this.loopLayout.flatMap((x) => Array(x.itemSize).fill(0)) : this.flatData(l);
        });
        const specs = this.faceSpecs().map((s) => ({ ...s, selected: false }));
        specs.push({ verts: ring, data, material: this.faceMaterial[this.loopFace[this.vertLoops(ring[0])[0]]] ?? 0, selected: true });
        const mode = this.mode;
        this.mode = 'face';
        this.clearSelection();
        this.rebuild(specs);
        const f = this.faceCount - 1;
        this.mode = mode;
        const verts = this.faceVerts(f);
        this.recomputeNormals(verts);
        this.selectRegion(verts);
        return f;
    }

    /** whether a face runs through just these vertices */
    private faceThrough(verts: number[]): boolean {
        const set = new Set(verts);
        return this.vertLoops(verts[0]).some((l) => {
            const fv = this.faceVerts(this.loopFace[l]);
            return fv.length === verts.length && fv.every((v) => set.has(v));
        });
    }

    /** the vertices of edges that go once round a loop, in order; null if they don't */
    private openLoop(edges: number[]): number[] | null {
        if (edges.length < 3) return null;
        const at = new Map<number, number[]>();
        for (const e of edges) for (const v of this.edgeVerts[e]) (at.get(v) ?? at.set(v, []).get(v)!).push(e);
        if ([...at.values()].some((list) => list.length !== 2)) return null;
        const ring: number[] = [];
        let e = edges[0];
        let v = this.edgeVerts[e][0];
        const used = new Set<number>();
        while (!used.has(e)) {
            used.add(e);
            ring.push(v);
            v = this.edgeVerts[e][0] === v ? this.edgeVerts[e][1] : this.edgeVerts[e][0];
            e = at.get(v)!.find((x) => x !== e)!;
        }
        return used.size === edges.length ? ring : null;
    }

    /**
     * Bevels the selected edges, as Blender's bevel with one segment: each edge becomes a strip
     * of face between its two faces, and where three or more meet (or the strip ends inside the
     * mesh), a face fills the corner. Starts with no width: returns the new vertices with which
     * way each moves per metre of width (from where they start), and the widest it can go before
     * a vertex passes the far end of its edge; or why it can't.
     */
    bevelEdges(): { verts: number[]; from: [number, number, number][]; dirs: [number, number, number][]; max: number } | string {
        const beveled = new Set([...this.selectedEdges].filter((e) => this.edgeLoops[e].length === 2));
        if (!beveled.size) return this.selectedEdges.size ? 'Bevel needs edges between two faces' : 'Select edges to bevel';
        const corners = new Set<number>();
        for (const e of beveled) for (const v of this.edgeVerts[e]) corners.add(v);
        // the faces round each corner, in order: each face's corner loop, with the edges in and out
        const fans = new Map<number, { loop: number; inEdge: number; outEdge: number }[]>();
        for (const u of corners) {
            const fan: { loop: number; inEdge: number; outEdge: number }[] = [];
            const first = this.vertLoops(u)[0];
            let l = first;
            for (let guard = 0; guard < 64; guard++) {
                const ls = this.faceLoops[this.loopFace[l]];
                const inEdge = this.loopEdge[ls[(ls.indexOf(l) + ls.length - 1) % ls.length]];
                const outEdge = this.loopEdge[l];
                fan.push({ loop: l, inEdge, outEdge });
                if (this.edgeLoops[outEdge].length !== 2) return 'Bevel needs its edges to end at vertices inside the mesh (not on an open edge)';
                const other = this.edgeLoops[outEdge].find((x) => x !== l)!;
                const ols = this.faceLoops[this.loopFace[other]];
                l = ols[(ols.indexOf(other) + 1) % ols.length];
                if (l === first) break;
            }
            if (fan.length !== this.vertLoops(u).length) return 'Bevel needs its edges to end at vertices with one fan of faces round them';
            fans.set(u, fan);
        }
        // the new points: where each is (a corner it starts at, and which way it goes)
        const points = new Map<string, { u: number; dir: number[]; n: number; id: number }>();
        const point = (key: string, u: number, dir: number[]) => {
            const p = points.get(key);
            if (p) { for (let k = 0; k < 3; k++) p.dir[k] += dir[k]; p.n++; return p.id; }
            const [x, y, z] = this.position(u);
            const id = this.addVertex(x, y, z, [...this.vertData[u]]);
            points.set(key, { u, dir: [...dir], n: 1, id });
            return id;
        };
        const unit = (u: number, e: number) => {
            const [a, b] = this.edgeVerts[e];
            const p = this.position(u), q = this.position(a === u ? b : a);
            const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
            const len = Math.hypot(...d) || 1;
            return { dir: d.map((x) => x / len), len };
        };
        let max = Infinity;
        // what each face's corner at a bevelled vertex becomes
        const replace = new Map<number, number[]>(); // loop → vertices
        for (const [u, fan] of fans) {
            const carrier = new Map<number, number>();
            const own: (number | null)[] = [];
            for (const { inEdge, outEdge } of fan) {
                const a = unit(u, inEdge), b = unit(u, outEdge);
                const aB = beveled.has(inEdge), bB = beveled.has(outEdge);
                const cross = [a.dir[1] * b.dir[2] - a.dir[2] * b.dir[1], a.dir[2] * b.dir[0] - a.dir[0] * b.dir[2], a.dir[0] * b.dir[1] - a.dir[1] * b.dir[0]];
                const sin = Math.max(0.1, Math.hypot(...cross));
                if (aB && bB) {
                    own.push(point(`f${u},${inEdge},${outEdge}`, u, a.dir.map((x, k) => (x + b.dir[k]) / sin)));
                    max = Math.min(max, (Math.min(a.len, b.len) / 2) * sin);
                } else if (aB) {
                    own.push(point(`e${u},${outEdge}`, u, b.dir.map((x) => x / sin)));
                    carrier.set(outEdge, points.get(`e${u},${outEdge}`)!.id);
                    max = Math.min(max, (b.len / 2) * sin);
                } else if (bB) {
                    own.push(point(`e${u},${inEdge}`, u, a.dir.map((x) => x / sin)));
                    carrier.set(inEdge, points.get(`e${u},${inEdge}`)!.id);
                    max = Math.min(max, (a.len / 2) * sin);
                } else own.push(null);
            }
            fan.forEach(({ loop, inEdge, outEdge }, i) => {
                const mine = own[i];
                if (mine !== null) replace.set(loop, [mine]);
                else {
                    // a face with no bevelled edge here: its corner goes along the edges that carry new points
                    const cin = carrier.get(inEdge), cout = carrier.get(outEdge);
                    replace.set(loop, cin !== undefined && cout !== undefined ? (cin === cout ? [cin] : [cin, cout])
                        : cin !== undefined ? [cin, u] : cout !== undefined ? [u, cout] : [u]);
                }
            });
        }
        const specs: FaceSpec[] = this.faceLoops.map((loops, f) => {
            const verts: number[] = [];
            const data: number[][] = [];
            for (const l of loops) for (const v of replace.get(l) ?? [this.loopVert[l]]) { verts.push(v); data.push([...this.loopData[l]]); }
            return { verts, data, material: this.faceMaterial[f], selected: false };
        });
        // which way round a new face goes: against the faces it borders
        const directed = new Set<string>();
        for (const s of specs) s.verts.forEach((v, i) => directed.add(`${v},${s.verts[(i + 1) % s.verts.length]}`));
        const orient = (verts: number[]) => (verts.some((v, i) => directed.has(`${v},${verts[(i + 1) % verts.length]}`)) ? [...verts].reverse() : verts);
        const added: FaceSpec[] = [];
        const corner = (l: number) => replace.get(l)![0];
        for (const e of beveled) {
            // the strip: from each face's new corners at the edge's two ends
            const [l1, l2] = this.edgeLoops[e];
            const next = (l: number) => { const ls = this.faceLoops[this.loopFace[l]]; return ls[(ls.indexOf(l) + 1) % ls.length]; };
            const verts = orient([corner(l1), corner(next(l1)), corner(l2), corner(next(l2))]);
            const data = [l1, next(l1), l2, next(l2)].map((l) => this.flatData(l));
            added.push({ verts, data: verts.map((v) => data[[corner(l1), corner(next(l1)), corner(l2), corner(next(l2))].indexOf(v)]), material: this.faceMaterial[this.loopFace[l1]], selected: true });
        }
        for (const s of added) s.verts.forEach((v, i) => directed.add(`${v},${s.verts[(i + 1) % s.verts.length]}`));
        for (const [u, fan] of fans) {
            // the corner: what's left of the hole round it
            const ring: number[] = [];
            for (const { loop } of fan) for (const v of replace.get(loop)!) if (ring[ring.length - 1] !== v) ring.push(v);
            while (ring.length > 1 && ring[0] === ring[ring.length - 1]) ring.pop();
            if (ring.length < 3) continue;
            if (ring.length === 3 && ring.includes(u)) {
                // the strip ends where the edges run on straight: no corner face (it would have no
                // area), the strip's end runs through the vertex instead
                const [p, q] = ring.filter((v) => v !== u).map((v) => [...points.values()].find((x) => x.id === v)!.dir);
                const c = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
                if (Math.hypot(...c) < 1e-3 * Math.hypot(...p) * Math.hypot(...q)) {
                    const [x, y] = ring.filter((v) => v !== u);
                    const strip = added.find((s) => s.verts.some((v, i) => (v === x && s.verts[(i + 1) % s.verts.length] === y) || (v === y && s.verts[(i + 1) % s.verts.length] === x)));
                    if (strip) {
                        const i = strip.verts.findIndex((v, k) => [x, y].includes(v) && [x, y].includes(strip.verts[(k + 1) % strip.verts.length]));
                        strip.verts.splice(i + 1, 0, u);
                        strip.data.splice(i + 1, 0, [...strip.data[i]]);
                        continue;
                    }
                }
            }
            const verts = orient(ring);
            const data = this.flatData(fan[0].loop);
            added.push({ verts, data: verts.map(() => [...data]), material: this.faceMaterial[this.loopFace[fan[0].loop]], selected: true });
        }
        const made = [...points.values()];
        const mode = this.mode;
        this.mode = 'face';
        this.clearSelection();
        const map = this.rebuild([...specs, ...added]);
        this.mode = mode;
        const verts: number[] = [], from: [number, number, number][] = [], dirs: [number, number, number][] = [];
        for (const p of made) {
            const v = map.get(p.id);
            if (v === undefined) continue;
            verts.push(v);
            from.push(this.position(v));
            dirs.push(p.dir.map((x) => x / p.n) as [number, number, number]);
        }
        const faces = [...this.selectedFaces];
        this.clearSelection();
        this.select(faces, true, 'face');
        if (mode !== 'face') {
            const picked = [...this.selected(mode)];
            this.clearSelection();
            this.select(picked, true, mode);
        }
        this.mode = mode;
        return { verts, from, dirs, max: Number.isFinite(max) ? max : 1 };
    }

    /* ── normals ──────────────────────────────────────────────── */

    /** Adds a corner attribute, 0 on every corner (degenerate triangles' too), and returns its layout. */
    addLoopAttribute(name: string, itemSize: number): AttributeLayout {
        const offset = this.loopLayout.reduce((n, l) => n + l.itemSize, 0);
        const layout: AttributeLayout = { name, itemSize, normalized: false, array: 'Float32Array', offset };
        this.loopLayout = [...this.loopLayout, layout];
        const zeros = Array<number>(itemSize).fill(0);
        for (const d of this.loopData) d.push(...zeros);
        for (const d of this.degenerate) for (const c of d.data) c.push(...zeros);
        return layout;
    }

    /** Where the loops' UVs are in their data, adding a `uv` attribute if there's none. */
    ensureUVs(): number {
        return (this.loopLayout.find((l) => l.name === 'uv' && l.itemSize === 2) ?? this.addLoopAttribute('uv', 2)).offset;
    }

    /** Where the loops' normals are in their data, adding a `normal` attribute if there's none. */
    ensureNormals(): number {
        return (this.loopLayout.find((l) => l.name === 'normal' && l.itemSize === 3) ?? this.addLoopAttribute('normal', 3)).offset;
    }

    /**
     * Shades faces smooth (as Blender's Shade Smooth): at each vertex, their corners share one
     * normal, the mean of the faces' by their angle there. With `maxAngle` (degrees, as Blender's
     * auto smooth), only across edges where the faces bend less than that: sharper edges stay
     * hard. Other faces keep their normals. Default: the selected faces.
     */
    shadeSmooth(faces: Iterable<number> = this.selectedFaces, maxAngle?: number): void {
        const o = this.ensureNormals();
        const chosen = new Set(faces);
        const normal = new Map<number, [number, number, number]>();
        const n = (f: number) => normal.get(f) ?? normal.set(f, this.faceNormal(f)).get(f)!;
        const cos = maxAngle === undefined ? -2 : Math.cos((maxAngle * Math.PI) / 180);
        const verts = new Set<number>();
        for (const f of chosen) for (const v of this.faceVerts(f)) verts.add(v);
        for (const v of verts) {
            const loops = this.vertLoops(v).filter((l) => chosen.has(this.loopFace[l]));
            // corners joined across smooth edges at the vertex
            const group = new Map(loops.map((l) => [l, l]));
            const root = (l: number): number => { while (group.get(l) !== l) l = group.get(l)!; return l; };
            for (const e of this.vertEdges[v]) {
                const around = this.edgeLoops[e].map((l) => this.loopFace[l]).filter((f) => chosen.has(f));
                if (around.length !== 2) continue;
                const [a, b] = around.map(n);
                if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < cos) continue;
                const [la, lb] = around.map((f) => loops.find((l) => this.loopFace[l] === f)!);
                if (la !== undefined && lb !== undefined) group.set(root(la), root(lb));
            }
            const sums = new Map<number, number[]>();
            for (const l of loops) {
                const s = sums.get(root(l)) ?? sums.set(root(l), [0, 0, 0]).get(root(l))!;
                const w = this.cornerAngle(l);
                const fn = n(this.loopFace[l]);
                for (let k = 0; k < 3; k++) s[k] += fn[k] * w;
            }
            for (const l of loops) {
                const s = sums.get(root(l))!;
                const len = Math.hypot(...s);
                const fn = n(this.loopFace[l]);
                for (let k = 0; k < 3; k++) this.loopData[l][o + k] = len ? s[k] / len : fn[k];
            }
        }
    }

    /** Shades faces flat (as Blender's Shade Flat): each corner has its face's normal. Default: the selected faces. */
    shadeFlat(faces: Iterable<number> = this.selectedFaces): void {
        const o = this.ensureNormals();
        for (const f of faces) {
            const n = this.faceNormal(f);
            for (const l of this.faceLoops[f]) for (let k = 0; k < 3; k++) this.loopData[l][o + k] = n[k];
        }
    }

    /** the angle of a face's corner, radians */
    private cornerAngle(l: number): number {
        const ls = this.faceLoops[this.loopFace[l]];
        const i = ls.indexOf(l);
        const at = this.position(this.loopVert[l]);
        const prev = this.position(this.loopVert[ls[(i + ls.length - 1) % ls.length]]);
        const next = this.position(this.loopVert[ls[(i + 1) % ls.length]]);
        const u = [prev[0] - at[0], prev[1] - at[1], prev[2] - at[2]], w = [next[0] - at[0], next[1] - at[1], next[2] - at[2]];
        return Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w) || 1))));
    }

    /**
     * Turns faces over (Blender's Flip): their corners run the other way round and their normals
     * point the other way. Default: the selected faces. Returns how many.
     */
    flipFaces(faces: Iterable<number> = this.selectedFaces): number {
        const flip = new Set(faces);
        if (!flip.size) return 0;
        const n = this.loopLayout.find((l) => l.name === 'normal' && l.itemSize === 3);
        const specs = this.faceSpecs().map((s, f) => {
            if (!flip.has(f)) return s;
            const order = [0, ...range(s.verts.length - 1).map((i) => s.verts.length - 1 - i)];
            const data = order.map((i) => {
                const d = [...s.data[i]];
                if (n) for (let k = 0; k < 3; k++) d[n.offset + k] = -d[n.offset + k];
                return d;
            });
            return { ...s, verts: order.map((i) => s.verts[i]), data };
        });
        this.rebuild(specs);
        return flip.size;
    }

    /**
     * Makes faces face outwards (Blender's Recalculate Outside): each connected part of them is
     * turned to agree with itself across its edges, then the whole part turned over if it faces
     * in, by its volume when it's closed, else by its face farthest from its middle. Default:
     * the selected faces. Returns how many faces were turned.
     */
    recalculateOutside(faces: Iterable<number> = this.selectedFaces): number {
        const chosen = new Set(faces);
        const flip = new Set<number>();
        const seen = new Set<number>();
        for (const start of chosen) {
            if (seen.has(start)) continue;
            // a part: faces joined by edges with two faces of it, turned to agree as they're reached
            const part: number[] = [];
            const turned = new Map<number, boolean>([[start, false]]);
            const queue = [start];
            seen.add(start);
            let closed = true;
            while (queue.length) {
                const f = queue.shift()!;
                part.push(f);
                for (const l of this.faceLoops[f]) {
                    const others = this.edgeLoops[this.loopEdge[l]].filter((x) => x !== l && chosen.has(this.loopFace[x]));
                    if (others.length !== 1) { closed = false; continue; }
                    const g = this.loopFace[others[0]];
                    // the same way along the edge: they disagree
                    const same = this.loopVert[others[0]] === this.loopVert[l];
                    const want = same !== turned.get(f)!;
                    if (seen.has(g)) continue;
                    seen.add(g);
                    turned.set(g, want);
                    queue.push(g);
                }
            }
            // which way it faces, as turned
            const verts = (f: number) => (turned.get(f) ? [...this.faceVerts(f)].reverse() : this.faceVerts(f));
            let inward: boolean;
            if (closed) {
                let volume = 0;
                for (const f of part) {
                    const p = verts(f).map((v) => this.position(v));
                    for (let i = 1; i + 1 < p.length; i++) {
                        const [a, b, c] = [p[0], p[i], p[i + 1]];
                        volume += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
                    }
                }
                inward = volume < 0;
            } else {
                const centre = [0, 0, 0];
                for (const f of part) this.faceCenter(f).forEach((x, k) => (centre[k] += x / part.length));
                let far = part[0], best = -1;
                for (const f of part) {
                    const c = this.faceCenter(f);
                    const d = Math.hypot(c[0] - centre[0], c[1] - centre[1], c[2] - centre[2]);
                    if (d > best) [far, best] = [f, d];
                }
                const n = this.faceNormal(far).map((x) => (turned.get(far) ? -x : x));
                const c = this.faceCenter(far);
                inward = n[0] * (c[0] - centre[0]) + n[1] * (c[1] - centre[1]) + n[2] * (c[2] - centre[2]) < 0;
            }
            for (const f of part) if (turned.get(f) !== inward) flip.add(f);
        }
        return flip.size ? this.flipFaces(flip) : 0;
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
        return { mode: this.mode, verts: [...this.selectedVerts], edges: [...this.selectedEdges], faces: [...this.selectedFaces], uv: [...this.uvSelected] };
    }

    /** Puts a selection back as it was. */
    setSelection(s: MeshSelection): void {
        this.mode = s.mode;
        this.clearSelection();
        for (const v of s.verts) this.selectedVerts.add(v);
        for (const e of s.edges) this.selectedEdges.add(e);
        for (const f of s.faces) this.selectedFaces.add(f);
        this.uvSelected.clear();
        for (const l of s.uv ?? []) if (l < this.loopCount) this.uvSelected.add(l);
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
