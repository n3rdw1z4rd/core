import {
    Box3, Color, Matrix3, Scene, Vector2, Vector3, type BufferGeometry, type Material, type Mesh, type MeshStandardMaterial, type Object3D,
    type SkinnedMesh, type Texture,
} from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { materialsOf, texturesLoaded, texturesOf, type ModelDoc } from './model';

/** Files to save, by name: text or bytes. @category Modeler */
export type ExportFiles = Record<string, string | Uint8Array>;

/** The formats the modeler exports. @category Modeler */
export type ExportFormat = 'glb' | 'gltf' | 'obj' | 'stl';

/** What to export: the whole model (default) or some of its objects. @category Modeler */
export interface ExportOptions {
    /** objects of the model, each with what's under it; default all of it */
    objects?: Object3D[];
}

/** A file name made from a model's name: no characters file systems refuse. @category Modeler */
export const fileNameOf = (name: string): string => name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').trim() || 'model';

/**
 * A copy of the model (or of some of its objects) in a scene of its own, to export: each object
 * where it is in the model, its meshes, materials and skeletons shared with or copied from it.
 *
 * @category Modeler
 */
export function exportScene(doc: ModelDoc, options: ExportOptions = {}): Scene {
    const scene = new Scene();
    scene.name = doc.name;
    doc.root.updateMatrixWorld(true);
    if (!options.objects) {
        const copy = cloneSkinned(doc.root);
        for (const child of [...copy.children]) scene.add(child);
    } else {
        // each object at its place in the model, even when its parent isn't exported
        const inverse = doc.root.matrixWorld.clone().invert();
        for (const object of options.objects) {
            const copy = cloneSkinned(object);
            copy.matrix.multiplyMatrices(inverse, object.matrixWorld).decompose(copy.position, copy.quaternion, copy.scale);
            scene.add(copy);
        }
    }
    scene.updateMatrixWorld(true);
    return scene;
}

/* ── glTF ──────────────────────────────────────────────────────── */

/**
 * The model as a `.glb`: one file, with its meshes, materials, textures, skins and animation
 * clips. Needs a browser (three's exporter reads textures through a canvas).
 *
 * @category Modeler
 */
export async function exportGlb(doc: ModelDoc, options: ExportOptions = {}): Promise<Uint8Array> {
    const scene = exportScene(doc, options);
    await texturesLoaded(scene);
    const out = await new GLTFExporter().parseAsync(scene, { binary: true, animations: doc.clips, onlyVisible: false });
    return new Uint8Array(out as ArrayBuffer);
}

const decodeBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const IMAGE_EXTENSIONS: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

/**
 * The model as a `.gltf`: the JSON, with its `.bin` and textures as files beside it, named after
 * the model (`Crate.gltf`, `Crate.bin`, `Crate_0.png`…).
 *
 * @category Modeler
 */
export async function exportGltf(doc: ModelDoc, options: ExportOptions = {}): Promise<ExportFiles> {
    const scene = exportScene(doc, options);
    await texturesLoaded(scene);
    const json = await new GLTFExporter().parseAsync(scene, { binary: false, animations: doc.clips, onlyVisible: false }) as {
        buffers?: { uri?: string }[];
        images?: { uri?: string; mimeType?: string; name?: string }[];
    };
    const name = fileNameOf(doc.name);
    const files: ExportFiles = {};
    const dataUri = (uri: string | undefined) => /^data:([^;,]*)(;base64)?,(.*)$/s.exec(uri ?? '');
    json.buffers?.forEach((buffer, i) => {
        const m = dataUri(buffer.uri);
        if (!m) return;
        const file = json.buffers!.length === 1 ? `${name}.bin` : `${name}_${i}.bin`;
        files[file] = decodeBase64(m[3]);
        buffer.uri = file;
    });
    json.images?.forEach((image, i) => {
        const m = dataUri(image.uri);
        if (!m) return;
        const file = `${name}_${i}${IMAGE_EXTENSIONS[m[1]] ?? '.png'}`;
        files[file] = decodeBase64(m[3]);
        image.uri = file;
        image.mimeType ??= m[1];
    });
    return { [`${name}.gltf`]: JSON.stringify(json, null, 2), ...files };
}

/* ── OBJ ───────────────────────────────────────────────────────── */

/** Options for {@link exportObj}. @category Modeler */
export interface ObjOptions extends ExportOptions {
    /**
     * The files of the model's textures, to put beside the `.mtl`: given a texture, its bytes and
     * a file name for them, or null to leave it out. Default {@link textureFile}, which needs a
     * browser; without one, the `.mtl` has no textures.
     */
    texture?: (texture: Texture) => Promise<{ name: string; bytes: Uint8Array } | null>;
}

/**
 * The model as Wavefront `.obj`, with a `.mtl` of its materials and their textures beside it.
 * Each mesh is an object (`o`), in its place in the model and, if skinned, in its current pose;
 * each material slot of a mesh uses its own material. OBJ has no skins or animations.
 *
 * @category Modeler
 */
export async function exportObj(doc: ModelDoc, options: ObjOptions = {}): Promise<ExportFiles> {
    const scene = exportScene(doc, options);
    await texturesLoaded(scene);
    const name = fileNameOf(doc.name);
    const files: ExportFiles = {};

    // each material once, under a name of its own
    const names = new Map<Material, string>();
    const used = new Set<string>();
    const nameOf = (m: Material) => {
        let n = names.get(m);
        if (n) return n;
        const base = (m.name || 'material').replace(/\s+/g, '_');
        n = base;
        for (let i = 2; used.has(n); i++) n = `${base}_${i}`;
        used.add(n);
        names.set(m, n);
        return n;
    };

    const lines: string[] = [`# ${doc.name}, exported by the Core Modeler`, `mtllib ${name}.mtl`];
    let vBase = 1;
    let tBase = 1;
    let nBase = 1;
    const v = new Vector3();
    const n = new Vector3();
    const uv = new Vector2();
    const normalMatrix = new Matrix3();
    const f = (x: number) => String(Math.abs(x) < 1e-12 ? 0 : +x.toFixed(6));

    scene.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh || !mesh.geometry.attributes.position) return;
        const g: BufferGeometry = mesh.geometry;
        const pos = g.attributes.position;
        const nor = g.attributes.normal;
        const uvs = g.attributes.uv;
        const materials = materialsOf(mesh);
        // a texture read glTF's way up (flipY off) has its UVs upside down for OBJ
        const flipV = materials.some((m) => (m as MeshStandardMaterial).map?.flipY === false);
        normalMatrix.getNormalMatrix(mesh.matrixWorld);

        lines.push(`o ${(mesh.name || 'mesh').replace(/\s+/g, '_')}`);
        for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i);
            if ((mesh as SkinnedMesh).isSkinnedMesh) (mesh as SkinnedMesh).applyBoneTransform(i, v);
            v.applyMatrix4(mesh.matrixWorld);
            lines.push(`v ${f(v.x)} ${f(v.y)} ${f(v.z)}`);
        }
        if (uvs) for (let i = 0; i < uvs.count; i++) {
            uv.set(uvs.getX(i), uvs.getY(i));
            lines.push(`vt ${f(uv.x)} ${f(flipV ? 1 - uv.y : uv.y)}`);
        }
        if (nor) for (let i = 0; i < nor.count; i++) {
            n.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize();
            lines.push(`vn ${f(n.x)} ${f(n.y)} ${f(n.z)}`);
        }

        const index = g.index;
        const count = index ? index.count : pos.count;
        const at = (i: number) => (index ? index.getX(i) : i);
        const corner = (i: number) => {
            const k = at(i);
            return `${vBase + k}${uvs || nor ? `/${uvs ? tBase + k : ''}` : ''}${nor ? `/${nBase + k}` : ''}`;
        };
        const groups = g.groups.length ? g.groups : [{ start: 0, count, materialIndex: 0 }];
        for (const group of groups) {
            const material = materials[group.materialIndex ?? 0] ?? materials[0];
            if (material) lines.push(`usemtl ${nameOf(material)}`);
            const end = Math.min(count, group.start + group.count);
            for (let i = group.start; i + 2 < end; i += 3) lines.push(`f ${corner(i)} ${corner(i + 1)} ${corner(i + 2)}`);
        }
        vBase += pos.count;
        if (uvs) tBase += uvs.count;
        if (nor) nBase += nor.count;
    });
    files[`${name}.obj`] = lines.join('\n') + '\n';

    // the materials, and their textures beside them
    const texture = options.texture ?? textureFile;
    const textureNames = new Map<Texture, string | null>();
    const fileOf = async (t: Texture) => {
        if (textureNames.has(t)) return textureNames.get(t)!;
        const file = await texture(t).catch(() => null);
        let fileName: string | null = null;
        if (file) {
            fileName = file.name;
            for (let i = 2; fileName in files; i++) fileName = file.name.replace(/(\.[^.]+)?$/, `_${i}$1`);
            files[fileName] = file.bytes;
        }
        textureNames.set(t, fileName);
        return fileName;
    };
    const mtl: string[] = [`# ${doc.name}, exported by the Core Modeler`];
    const c = (color: Color) => `${f(color.r)} ${f(color.g)} ${f(color.b)}`;
    for (const [material, mname] of names) {
        const m = material as MeshStandardMaterial;
        mtl.push('', `newmtl ${mname}`);
        if (m.color) mtl.push(`Kd ${c(m.color)}`);
        if (m.emissive) mtl.push(`Ke ${c(m.emissive)}`);
        if (m.roughness !== undefined) mtl.push(`Ns ${f(Math.round((1 - m.roughness) ** 2 * 1000))}`, `Pr ${f(m.roughness)}`);
        if (m.metalness !== undefined) mtl.push(`Pm ${f(m.metalness)}`);
        if (m.transparent || m.opacity < 1) mtl.push(`d ${f(m.opacity)}`);
        mtl.push('illum 2');
        const keys: Record<string, string> = { map: 'map_Kd', normalMap: 'norm', emissiveMap: 'map_Ke', roughnessMap: 'map_Pr', metalnessMap: 'map_Pm', alphaMap: 'map_d', bumpMap: 'map_Bump' };
        for (const [key, t] of texturesOf(m)) {
            const statement = keys[key];
            const fileName = statement ? await fileOf(t) : null;
            if (fileName) mtl.push(`${statement} ${fileName}`);
        }
    }
    files[`${name}.mtl`] = mtl.join('\n') + '\n';
    return files;
}

/**
 * A texture's image as a `.png` file, through a canvas (so a browser's). Named after the
 * texture, or `texture.png`. Null where there's no canvas, or the image isn't there.
 *
 * @category Modeler
 */
export async function textureFile(texture: Texture): Promise<{ name: string; bytes: Uint8Array } | null> {
    if (typeof document === 'undefined') return null;
    const image = texture.image as (CanvasImageSource & { width: number; height: number }) | { data: ArrayLike<number>; width: number; height: number } | null;
    if (!image || !image.width || !image.height) return null;
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if ('data' in image && image.data) {
        // raw pixels (a TGA, a DataTexture): RGBA, or RGB
        const px = image.data;
        const channels = px.length / (image.width * image.height);
        const out = ctx.createImageData(image.width, image.height);
        for (let i = 0, j = 0; i < out.data.length; i += 4, j += channels) {
            out.data[i] = px[j];
            out.data[i + 1] = px[j + 1];
            out.data[i + 2] = px[j + 2];
            out.data[i + 3] = channels === 4 ? px[j + 3] : 255;
        }
        ctx.putImageData(out, 0, 0);
    } else {
        ctx.drawImage(image as CanvasImageSource, 0, 0);
    }
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return null;
    const base = (texture.name || 'texture').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_') || 'texture';
    return { name: `${base}.png`, bytes: new Uint8Array(await blob.arrayBuffer()) };
}

/* ── STL ───────────────────────────────────────────────────────── */

/** Options for {@link exportStl}. @category Modeler */
export interface StlOptions extends ExportOptions {
    /** binary (default), or ASCII text */
    binary?: boolean;
    /**
     * Multiplies sizes: models are in metres, and slicers read STL as millimetres, so the
     * default is 1000. Ignored with `height`.
     */
    scale?: number;
    /** scales the model to this height (along the up axis), in the file's units */
    height?: number;
    /** the up axis of the file: `'z'` (default), as slicers have it, or `'y'`, as three.js does */
    up?: 'y' | 'z';
    /** one file for each mesh (`Model_Crate.stl`…), instead of one for all */
    perMesh?: boolean;
}

/**
 * The model as `.stl`, for 3D printing: its meshes' triangles in their places (skinned meshes in
 * their current pose), turned Z-up and in millimetres by default. STL has no colours, materials
 * or UVs.
 *
 * @category Modeler
 */
export function exportStl(doc: ModelDoc, options: StlOptions = {}): ExportFiles {
    const scene = exportScene(doc, options);
    if ((options.up ?? 'z') === 'z') scene.rotation.x = Math.PI / 2; // +Y goes to +Z
    scene.updateMatrixWorld(true);
    let scale = options.scale ?? 1000;
    if (options.height) {
        const size = boundsOf(scene).getSize(new Vector3());
        const h = (options.up ?? 'z') === 'z' ? size.z : size.y;
        scale = h > 0 ? options.height / h : 1;
    }
    scene.scale.setScalar(scale);
    scene.updateMatrixWorld(true);

    const binary = options.binary ?? true;
    const write = (object: Object3D): string | Uint8Array => {
        const out = new STLExporter().parse(object, { binary }) as unknown as string | DataView;
        return typeof out === 'string' ? out : new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
    };
    const name = fileNameOf(doc.name);
    if (!options.perMesh) return { [`${name}.stl`]: write(scene) };
    const files: ExportFiles = {};
    let i = 0;
    scene.traverse((o) => {
        if (!(o as Mesh).isMesh) return;
        let file = `${name}_${fileNameOf(o.name || `mesh${i}`)}.stl`;
        for (let k = 2; file in files; k++) file = `${name}_${fileNameOf(o.name || `mesh${i}`)}_${k}.stl`;
        files[file] = write(o);
        i++;
    });
    return files;
}

/** the bounds of the meshes under `object`, as placed (skinned ones posed) */
const boundsOf = (object: Object3D): Box3 => new Box3().setFromObject(object, true);
