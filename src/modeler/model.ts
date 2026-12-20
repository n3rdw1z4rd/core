import { Group, type AnimationClip, type BufferGeometry, type Material, type Mesh, type Object3D, type Texture } from 'three';

/**
 * The model the modeler edits: a few objects (meshes, their armature, empties) under one root,
 * with their materials and animation clips. Milestone 1 holds the meshes as three.js geometry, as
 * imported; the editable mesh replaces that in milestone 2 (see the modeler's design).
 *
 * @category Modeler
 */
export interface ModelDoc {
    /** what it's called: the file or prefab it came from, without its extension */
    name: string;
    /** its objects; the root itself is never exported as an object of its own */
    root: Group;
    clips: AnimationClip[];
    /** what the import couldn't bring across */
    notes: string[];
}

/** A new, empty model. @category Modeler */
export function emptyModel(name = 'Model'): ModelDoc {
    const root = new Group();
    root.name = name;
    return { name, root, clips: [], notes: [] };
}

/** What a model, or one object of it, is made of. @category Modeler */
export interface ModelStats {
    objects: number;
    meshes: number;
    /** of the meshes as drawn: a vertex split at a UV seam or a hard edge counts twice */
    vertices: number;
    triangles: number;
    materials: number;
    textures: number;
    bones: number;
}

/** The materials of a mesh, as a list. @category Modeler */
export const materialsOf = (mesh: Mesh): Material[] => (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).filter(Boolean);

const TEXTURE_KEYS = ['map', 'normalMap', 'emissiveMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap', 'bumpMap', 'specularMap', 'lightMap'] as const;

/** The textures a material uses, by what for (`map`, `normalMap`…). @category Modeler */
export function texturesOf(material: Material): [string, Texture][] {
    const m = material as unknown as Record<string, unknown>;
    return TEXTURE_KEYS.flatMap((k) => (m[k] && (m[k] as Texture).isTexture ? [[k, m[k] as Texture] as [string, Texture]] : []));
}

const trianglesOf = (g: BufferGeometry) => Math.floor((g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3);

/**
 * Counts what `object` and everything under it is made of. With `root`, `object` is a model's
 * root, which isn't counted as an object.
 *
 * @category Modeler
 */
export function modelStats(object: Object3D, root = false): ModelStats {
    const out: ModelStats = { objects: 0, meshes: 0, vertices: 0, triangles: 0, materials: 0, textures: 0, bones: 0 };
    const materials = new Set<Material>();
    const textures = new Set<Texture>();
    object.traverse((o) => {
        if (o !== object || !root) out.objects++;
        if ((o as { isBone?: boolean }).isBone) out.bones++;
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        out.meshes++;
        out.vertices += mesh.geometry.attributes.position?.count ?? 0;
        out.triangles += trianglesOf(mesh.geometry);
        for (const m of materialsOf(mesh)) {
            materials.add(m);
            for (const [, t] of texturesOf(m)) textures.add(t);
        }
    });
    out.materials = materials.size;
    out.textures = textures.size;
    return out;
}

/** "3 meshes · 1,204 triangles" and so on, leaving out what's 0. @category Modeler */
export function describeStats(s: ModelStats): string {
    const n = (count: number, one: string, many = `${one}s`) => (count ? `${count.toLocaleString('en')} ${count === 1 ? one : many}` : '');
    return [n(s.meshes, 'mesh', 'meshes'), n(s.vertices, 'vertex', 'vertices'), n(s.triangles, 'triangle'), n(s.materials, 'material'), n(s.textures, 'texture'), n(s.bones, 'bone')]
        .filter(Boolean).join(' · ') || 'empty';
}

/**
 * Waits until the images of the model's textures have loaded (or failed), up to `ms`: three's
 * loaders give a texture at once and its image later, and exporting needs the pixels.
 *
 * @category Modeler
 */
export async function texturesLoaded(object: Object3D, ms = 10_000): Promise<void> {
    const textures = new Set<Texture>();
    object.traverse((o) => {
        if ((o as Mesh).isMesh) for (const m of materialsOf(o as Mesh)) for (const [, t] of texturesOf(m)) textures.add(t);
    });
    const ready = (t: Texture) => {
        const img = t.image as { complete?: boolean; width?: number; data?: unknown } | null | undefined;
        if (!img) return false;
        // a data texture still loading has its size but no pixels yet
        if ('data' in img && img.data == null) return false;
        if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) return img.complete;
        return true;
    };
    const end = Date.now() + ms;
    while ([...textures].some((t) => !ready(t)) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
}
