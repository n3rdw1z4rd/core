import { Euler, Quaternion } from 'three';
import type { EntityDoc, Vec3 } from '../three/world';
import { assetKind, normalizePath } from './assets';
import { materialDoc, type MaterialDoc } from './media';
import { PREFAB_FORMAT, PREFAB_VERSION, type PrefabDoc } from './prefabs';

/*
 * Reading Unity packages (.unitypackage): models, textures, materials and prefabs, turned into a
 * project's assets, material assets and prefabs. Nothing here needs a browser: the package is
 * unzipped with DecompressionStream, which Node has too.
 */

/* ── the package ───────────────────────────────────────────────── */

/**
 * One asset of a Unity package: its path in the Unity project (`Assets/…`), the file, and its
 * `.meta` (Unity's import settings, as text).
 *
 * @category Engine
 */
export interface UnityAsset {
    guid: string;
    path: string;
    bytes: Uint8Array | null;
    meta: string;
}

/** A Unity package's assets, by GUID (folders, which have no file, are left out). @category Engine */
export type UnityPackage = Map<string, UnityAsset>;

/**
 * Reads a `.unitypackage`: a gzipped tar with a folder per asset, named by its GUID, holding
 * `pathname`, `asset` and `asset.meta`.
 *
 * @category Engine
 */
export async function readUnityPackage(bytes: Uint8Array): Promise<UnityPackage> {
    const tar = isGzip(bytes) ? await gunzip(bytes) : bytes;
    const parts = new Map<string, { pathname?: string; asset?: Uint8Array; meta?: string }>();
    const decoder = new TextDecoder();
    for (const { name, data } of readTar(tar)) {
        const m = /^(?:\.\/)?([0-9a-fA-F]{32})\/(pathname|asset|asset\.meta)$/.exec(name);
        if (!m) continue;
        const entry = parts.get(m[1]) ?? {};
        if (m[2] === 'pathname') entry.pathname = decoder.decode(data).split('\n')[0].trim();
        else if (m[2] === 'asset') entry.asset = data;
        else entry.meta = decoder.decode(data);
        parts.set(m[1], entry);
    }
    const out: UnityPackage = new Map();
    for (const [guid, p] of parts) {
        if (!p.pathname || !p.asset) continue;
        out.set(guid, { guid, path: p.pathname, bytes: p.asset, meta: p.meta ?? '' });
    }
    return out;
}

const isGzip = (b: Uint8Array) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
    const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** the files of a tar archive (ustar, with GNU long names and pax paths) */
function* readTar(tar: Uint8Array): Generator<{ name: string; data: Uint8Array }> {
    const decoder = new TextDecoder();
    const str = (at: number, len: number) => {
        const b = tar.subarray(at, at + len);
        const end = b.indexOf(0);
        return decoder.decode(end < 0 ? b : b.subarray(0, end));
    };
    let at = 0;
    let longName: string | null = null;
    while (at + 512 <= tar.length) {
        if (tar[at] === 0) break; // the end: zero blocks
        const size = parseInt(str(at + 124, 12).trim() || '0', 8);
        const type = String.fromCharCode(tar[at + 156] || 48);
        const prefix = str(at + 257, 6).startsWith('ustar') ? str(at + 345, 155) : '';
        let name = prefix ? `${prefix}/${str(at, 100)}` : str(at, 100);
        const data = tar.subarray(at + 512, at + 512 + size);
        at += 512 + Math.ceil(size / 512) * 512;
        if (type === 'L') {
            longName = decoder.decode(data).replace(/\0+$/, '');
            continue;
        }
        if (type === 'x') {
            const path = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(decoder.decode(data));
            if (path) longName = path[1];
            continue;
        }
        if (type === 'g') continue;
        if (longName !== null) {
            name = longName;
            longName = null;
        }
        if (type === '0' || type === '\0' || type === '7') yield { name, data };
    }
}

/* ── Unity's YAML ──────────────────────────────────────────────── */

/** A value in one of Unity's YAML files. @category Engine */
export type UnityValue = string | number | UnityValue[] | { [key: string]: UnityValue };
/** A mapping in one of Unity's YAML files. @category Engine */
export type UnityMap = { [key: string]: UnityValue };

/**
 * One object of a Unity YAML file: `--- !u!<classId> &<fileId>`, then its type (`GameObject`,
 * `Transform`, `Material`…) and its fields.
 *
 * @category Engine
 */
export interface UnityObject {
    classId: number;
    fileId: string;
    type: string;
    data: UnityMap;
    /** a stub standing for an object of another prefab (newer prefabs) */
    stripped: boolean;
}

/**
 * Reads a Unity YAML file (a scene, prefab, material or `.meta`): Unity writes a small,
 * regular part of YAML, which this reads. A file with no `---` objects (a `.meta`) gives one
 * object with class 0.
 *
 * @category Engine
 */
export function parseUnityYaml(text: string): UnityObject[] {
    const out: UnityObject[] = [];
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    let header: { classId: number; fileId: string; stripped: boolean } | null = { classId: 0, fileId: '0', stripped: false };
    let body: string[] = [];
    const flush = () => {
        if (!header) return;
        const map = parseBlock(body);
        const keys = Object.keys(map);
        if (header.classId === 0 && !keys.length) return;
        if (header.classId === 0) out.push({ ...header, type: '', data: map });
        else {
            const type = keys[0] ?? '';
            const data = map[type];
            out.push({ ...header, type, data: data && typeof data === 'object' && !Array.isArray(data) ? data : {} });
        }
    };
    for (const line of lines) {
        if (line.startsWith('%')) continue;
        const doc = /^--- !u!(\d+) &(-?\d+)( stripped)?/.exec(line);
        if (doc) {
            flush();
            header = { classId: Number(doc[1]), fileId: doc[2], stripped: !!doc[3] };
            body = [];
        } else if (line.startsWith('---')) {
            flush();
            header = { classId: 0, fileId: '0', stripped: false };
            body = [];
        } else {
            body.push(line);
        }
    }
    flush();
    return out;
}

const indentOf = (line: string) => line.length - line.trimStart().length;

/** a block of lines (a mapping, or a list of `- ` items) */
function parseBlock(lines: string[]): UnityMap {
    const value = parseNode(lines.filter((l) => l.trim() && !l.trimStart().startsWith('#')), 0, 0).value;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/** the node starting at `lines[i]`, at indent `indent`: a mapping or a list; returns where it ends */
function parseNode(lines: string[], i: number, indent: number): { value: UnityValue; next: number } {
    if (i >= lines.length) return { value: {}, next: i };
    const first = lines[i];
    if (first.trimStart().startsWith('- ') || first.trim() === '-') return parseList(lines, i, indentOf(first));
    return parseMap(lines, i, Math.max(indent, indentOf(first)));
}

function parseMap(lines: string[], i: number, indent: number): { value: UnityMap; next: number } {
    const map: UnityMap = {};
    while (i < lines.length) {
        const line = lines[i];
        const ind = indentOf(line);
        if (ind < indent || line.trimStart().startsWith('- ')) break;
        if (ind > indent) { i++; continue; } // (a stray line: skip it)
        const { key, rest } = splitKey(line.trim());
        i++;
        if (key === null) continue;
        if (rest !== '') {
            // a scalar, maybe wrapped over the next, more indented lines
            let text = rest;
            while (i < lines.length && indentOf(lines[i]) > indent && !isKeyLine(lines[i].trim()) && !lines[i].trimStart().startsWith('- ') && !/^["']/.test(rest) && !rest.startsWith('{') && !rest.startsWith('[')) {
                text += ' ' + lines[i].trim();
                i++;
            }
            map[key] = parseScalar(text);
        } else if (i < lines.length && (indentOf(lines[i]) > indent || (indentOf(lines[i]) === indent && lines[i].trimStart().startsWith('- ')))) {
            // a nested mapping, or a list (Unity writes list items at the key's indent)
            const node = parseNode(lines, i, indentOf(lines[i]));
            map[key] = node.value;
            i = node.next;
        } else {
            map[key] = '';
        }
    }
    return { value: map, next: i };
}

function parseList(lines: string[], i: number, indent: number): { value: UnityValue[]; next: number } {
    const list: UnityValue[] = [];
    while (i < lines.length) {
        const line = lines[i];
        if (indentOf(line) !== indent || !(line.trimStart().startsWith('- ') || line.trim() === '-')) break;
        const item = line.trim() === '-' ? '' : line.trimStart().slice(2);
        const itemIndent = indent + 2;
        if (isKeyLine(item.trim()) && !item.trim().startsWith('{')) {
            // `- key: value`, and more keys of the same item below it
            const rest = [' '.repeat(itemIndent) + item.trim()];
            i++;
            while (i < lines.length && indentOf(lines[i]) >= itemIndent) rest.push(lines[i++]);
            list.push(parseMap(rest, 0, itemIndent).value);
        } else if (item.trim() === '') {
            i++;
            const node = parseNode(lines, i, indentOf(lines[i] ?? ''));
            list.push(node.value);
            i = node.next;
        } else {
            list.push(parseScalar(item.trim()));
            i++;
        }
    }
    return { value: list, next: i };
}

const isKeyLine = (s: string) => splitKey(s).key !== null;

/** `key: rest`; key null if the line isn't one (a key ends at the first `: ` outside quotes) */
function splitKey(s: string): { key: string | null; rest: string } {
    if (s.startsWith('{') || s.startsWith('[') || s.startsWith('"') || s.startsWith("'")) return { key: null, rest: s };
    const m = /^([^:{}[\],]+?):(?:\s+(.*))?$/.exec(s);
    if (!m) return { key: null, rest: s };
    return { key: m[1].trim(), rest: (m[2] ?? '').trim() };
}

function parseScalar(s: string): UnityValue {
    if (s.startsWith('{') || s.startsWith('[')) return parseFlow(s, { at: 0 });
    if (s.startsWith("'")) return s.slice(1, s.endsWith("'") ? -1 : undefined).replace(/''/g, "'");
    if (s.startsWith('"')) {
        try { return JSON.parse(s) as string; } catch { return s.slice(1, -1); }
    }
    if (/^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) {
        const n = Number(s);
        // GUIDs and long ids stay text (they don't fit in a number)
        return Number.isSafeInteger(n) || !/^-?\d+$/.test(s) ? n : s;
    }
    return s;
}

/** a flow value: `{a: 1, b: {c: 2}}` or `[1, 2]` */
function parseFlow(s: string, pos: { at: number }): UnityValue {
    const ws = () => { while (pos.at < s.length && /\s/.test(s[pos.at])) pos.at++; };
    ws();
    if (s[pos.at] === '{') {
        pos.at++;
        const map: UnityMap = {};
        for (;;) {
            ws();
            if (s[pos.at] === '}') { pos.at++; break; }
            if (pos.at >= s.length) break;
            const colon = s.indexOf(':', pos.at);
            if (colon < 0) break;
            const key = s.slice(pos.at, colon).trim();
            pos.at = colon + 1;
            map[key] = parseFlow(s, pos);
            ws();
            if (s[pos.at] === ',') pos.at++;
        }
        return map;
    }
    if (s[pos.at] === '[') {
        pos.at++;
        const list: UnityValue[] = [];
        for (;;) {
            ws();
            if (s[pos.at] === ']') { pos.at++; break; }
            if (pos.at >= s.length) break;
            list.push(parseFlow(s, pos));
            ws();
            if (s[pos.at] === ',') pos.at++;
        }
        return list;
    }
    let end = pos.at;
    while (end < s.length && !',}]'.includes(s[end])) end++;
    const v = parseScalar(s.slice(pos.at, end).trim());
    pos.at = end;
    return v;
}

/* ── reading values ────────────────────────────────────────────── */

const asMap = (v: UnityValue | undefined): UnityMap => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const asList = (v: UnityValue | undefined): UnityValue[] => (Array.isArray(v) ? v : []);
const num = (v: UnityValue | undefined, d = 0): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
const str = (v: UnityValue | undefined): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** a reference to another object: `{fileID: 400000}`, or in another asset with `guid` */
interface Ref { fileId: string; guid: string }
const ref = (v: UnityValue | undefined): Ref => {
    const m = asMap(v);
    return { fileId: str(m.fileID), guid: str(m.guid) };
};
const isNull = (r: Ref) => !r.fileId || r.fileId === '0';

const vec3 = (v: UnityValue | undefined, d: Vec3 = [0, 0, 0]): Vec3 => {
    const m = asMap(v);
    return [num(m.x, d[0]), num(m.y, d[1]), num(m.z, d[2])];
};

/* ── units and axes ────────────────────────────────────────────── */

/*
 * Unity is left-handed, three.js right-handed; both are Y-up. A point (x, y, z) in Unity is
 * (x, y, -z) here; a rotation (x, y, z, w) is (-x, -y, z, w).
 *
 * A mesh's vertices are as its FBX file has them (three's FBXLoader leaves them as they are),
 * while Unity's import mirrors X (FBX is right-handed) and scales by the file's units. Mirroring
 * X and then Z is half a turn around Y: so a Unity mesh, shown here, is the FBX mesh turned half a
 * turn around Y and scaled.
 */

const unityPosition = (p: Vec3): Vec3 => [p[0], p[1], -p[2]];

function unityRotation(v: UnityValue | undefined): Quaternion {
    const m = asMap(v);
    return new Quaternion(-num(m.x), -num(m.y), num(m.z), num(m.w, 1)).normalize();
}

const HALF_TURN_Y = new Quaternion().setFromAxisAngle({ x: 0, y: 1, z: 0 } as any, Math.PI);

function eulerOf(q: Quaternion): Vec3 {
    const e = new Euler().setFromQuaternion(q, 'XYZ');
    const r = (x: number) => (Math.abs(x) < 1e-9 ? 0 : x);
    return [r(e.x), r(e.y), r(e.z)];
}

/**
 * The scale Unity imports an FBX with: its `.meta`'s global scale, times the file's units (FBX's
 * `UnitScaleFactor` is centimetres per unit; Unity's units are metres) when it uses them.
 *
 * @category Engine
 */
export function unityModelScale(meta: string, fbx: Uint8Array | null): number {
    const importer = asMap(parseUnityYaml(meta)[0]?.data.ModelImporter);
    const meshes = asMap(importer.meshes);
    const global = num(meshes.globalScale, 1);
    if (meshes.fileScale !== undefined && meshes.useFileScale === undefined) return global * num(meshes.fileScale, 1);
    const useFile = num(meshes.useFileScale, 1) !== 0 && num(meshes.useFileUnits, 1) !== 0;
    return useFile && fbx ? global * fbxUnitScale(fbx) / 100 : global;
}

/** An FBX file's `UnitScaleFactor` (centimetres per unit), binary or text; 1 if it has none. */
export function fbxUnitScale(bytes: Uint8Array): number {
    const name = new TextEncoder().encode('UnitScaleFactor');
    const at = indexOfBytes(bytes, name);
    if (at < 0) return 1;
    if (bytes[0] === 0x4b) {
        // binary: the property's values follow its name: strings ('S' + length), then 'D' + a double
        let i = at + name.length;
        for (let n = 0; n < 6 && i < bytes.length; n++) {
            const t = bytes[i];
            if (t === 0x53) { // 'S'
                const len = bytes[i + 1] | (bytes[i + 2] << 8) | (bytes[i + 3] << 16) | (bytes[i + 4] << 24);
                i += 5 + len;
            } else if (t === 0x44) { // 'D'
                const v = new DataView(bytes.buffer, bytes.byteOffset + i + 1, 8).getFloat64(0, true);
                return Number.isFinite(v) && v > 0 ? v : 1;
            } else {
                break;
            }
        }
        return 1;
    }
    // text: P: "UnitScaleFactor", "double", "Number", "",100
    const line = new TextDecoder().decode(bytes.subarray(at, Math.min(bytes.length, at + 200))).split('\n')[0];
    const v = Number(line.split(',').pop());
    return Number.isFinite(v) && v > 0 ? v : 1;
}

function indexOfBytes(hay: Uint8Array, needle: Uint8Array): number {
    outer: for (let i = 0; i + needle.length <= hay.length; i++) {
        for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
        return i;
    }
    return -1;
}

/**
 * The names of the objects in an imported model, by the file ID Unity gives them (a prefab
 * points at a mesh of an FBX by its file ID): from the `.meta`'s `fileIDToRecycleName` (older
 * Unity) or `internalIDToNameTable` (newer).
 *
 * @category Engine
 */
export function unityModelNames(meta: string): Map<string, string> {
    const importer = asMap(parseUnityYaml(meta)[0]?.data.ModelImporter);
    const out = new Map<string, string>();
    for (const [id, name] of Object.entries(asMap(importer.fileIDToRecycleName))) out.set(id, str(name));
    for (const item of asList(importer.internalIDToNameTable)) {
        const m = asMap(item);
        const first = asMap(m.first);
        for (const id of Object.values(first)) out.set(str(id), str(m.second));
    }
    return out;
}

/* ── materials ─────────────────────────────────────────────────── */

/** a material's textures, floats and colours, by property name (both of Unity's layouts) */
function savedProperties(material: UnityMap): { textures: Map<string, Ref>; floats: Map<string, number>; colors: Map<string, UnityMap> } {
    const saved = asMap(material.m_SavedProperties);
    const entries = (list: UnityValue | undefined) => asList(list).flatMap((item): [string, UnityValue][] => {
        const m = asMap(item);
        // serializedVersion 2: { first: { name: _MainTex }, second: … }; 3: { _MainTex: … }
        if ('first' in m && 'second' in m) return [[str(asMap(m.first).name), m.second]];
        return Object.entries(m);
    });
    return {
        textures: new Map(entries(saved.m_TexEnvs).map(([k, v]) => [k, ref(asMap(v).m_Texture)])),
        floats: new Map(entries(saved.m_Floats).map(([k, v]) => [k, num(v)])),
        colors: new Map(entries(saved.m_Colors).map(([k, v]) => [k, asMap(v)])),
    };
}

const BUILTIN_SHADER = '0000000000000000f000000000000000';

const channel = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
const hexOf = (c: UnityMap, scale = 1) => `#${channel(num(c.r, 1) * scale)}${channel(num(c.g, 1) * scale)}${channel(num(c.b, 1) * scale)}`;

/**
 * A Unity material (`.mat`) as a material asset. `texturePath` gives the project path of a
 * texture by its GUID (null if it isn't there). Unity's Standard shader and URP's Lit shader are
 * read: their main texture and colour, normal map, emission, metallic and smoothness, and
 * transparency or cut-outs. A material using another shader keeps its main texture and colour,
 * by their usual names, or else its first texture, and `custom` says so.
 *
 * @category Engine
 */
export function unityMaterial(text: string, texturePath: (guid: string) => string | null): { doc: MaterialDoc; custom: boolean } {
    const obj = parseUnityYaml(text).find((o) => o.type === 'Material');
    const material = obj?.data ?? {};
    const { textures, floats, colors } = savedProperties(material);
    const shader = ref(material.m_Shader);
    const custom = !!shader.guid && shader.guid !== BUILTIN_SHADER;
    const tex = (...names: string[]) => {
        for (const n of names) {
            const r = textures.get(n);
            const p = r && r.guid ? texturePath(r.guid) : null;
            if (p) return p;
        }
        return undefined;
    };
    const color = colors.get('_BaseColor') ?? colors.get('_Color');
    let map = tex('_BaseMap', '_MainTex', '_BaseColorMap', '_Albedo', '_Texture', '_Diffuse');
    if (!map && custom) for (const r of textures.values()) { const p = r.guid ? texturePath(r.guid) : null; if (p) { map = p; break; } }
    const keywords = str(material.m_ShaderKeywords).split(/\s+/);
    const emission = colors.get('_EmissionColor');
    const emissiveMap = tex('_EmissionMap');
    const glows = keywords.includes('_EMISSION') || (!!emission && (num(emission.r, 0) + num(emission.g, 0) + num(emission.b, 0)) > 0 && !!emissiveMap);
    const doc: Omit<MaterialDoc, 'format' | 'version'> = { name: str(material.m_Name) };
    if (color) doc.color = hexOf(color);
    if (map) doc.map = map;
    const normal = tex('_BumpMap', '_NormalMap');
    if (normal) doc.normalMap = normal;
    if (glows && emission) {
        // HDR emission colours go over 1: the brightest channel is the intensity
        const peak = Math.max(num(emission.r, 0), num(emission.g, 0), num(emission.b, 0), 1);
        doc.emissive = hexOf(emission, 1 / peak);
        if (peak > 1) doc.emissiveIntensity = Math.round(peak * 1000) / 1000;
        if (emissiveMap) doc.emissiveMap = emissiveMap;
    }
    doc.metalness = floats.get('_Metallic') ?? 0;
    const smooth = floats.get('_Smoothness') ?? floats.get('_Glossiness');
    doc.roughness = smooth === undefined ? 1 : Math.round((1 - smooth) * 1000) / 1000;
    // Standard: _Mode 1 cut-out, 2 fade, 3 transparent; URP: _Surface 1 transparent, _AlphaClip
    const mode = floats.get('_Mode') ?? 0;
    const transparent = mode >= 2 || floats.get('_Surface') === 1;
    if (mode === 1 || floats.get('_AlphaClip') === 1) doc.alphaTest = floats.get('_Cutoff') ?? 0.5;
    if (transparent) {
        doc.transparent = true;
        doc.opacity = num(color?.a, 1);
    }
    if (floats.get('_Cull') === 0) doc.doubleSided = true;
    return { doc: materialDoc(doc), custom };
}

/* ── the import ────────────────────────────────────────────────── */

/** What a package holds, for choosing what to import. @category Engine */
export interface UnityContents {
    prefabs: UnityAsset[];
    models: UnityAsset[];
    textures: UnityAsset[];
    materials: UnityAsset[];
    /** assets of other kinds (scenes, scripts, shaders, …), which aren't imported */
    other: UnityAsset[];
}

const extOf = (path: string) => (/\.[^./]+$/.exec(path)?.[0] ?? '').toLowerCase();

/** A package's assets, by kind. @category Engine */
export function unityContents(pkg: UnityPackage): UnityContents {
    const out: UnityContents = { prefabs: [], models: [], textures: [], materials: [], other: [] };
    for (const a of pkg.values()) {
        const ext = extOf(a.path);
        if (ext === '.prefab') out.prefabs.push(a);
        else if (ext === '.mat') out.materials.push(a);
        else if (ext === '.fbx' || ext === '.glb' || ext === '.gltf') out.models.push(a);
        else if (assetKind(a.path) === 'texture') out.textures.push(a);
        else out.other.push(a);
    }
    for (const list of Object.values(out) as UnityAsset[][]) list.sort((a, b) => a.path.localeCompare(b.path));
    return out;
}

/**
 * Where an asset of a Unity project goes in a project: `Assets/Pack/Models/A.fbx` is
 * `assets/Pack/Models/A.fbx`.
 *
 * @category Engine
 */
export function unityProjectPath(unityPath: string): string {
    return normalizePath(`assets/${unityPath.replace(/^Assets\//, '')}`);
}

/** The material asset a Unity material becomes: `….mat` is `….material.json`. @category Engine */
export function unityMaterialPath(unityPath: string): string {
    return unityProjectPath(unityPath).replace(/\.mat$/i, '') + '.material.json';
}

/** What importing from a Unity package makes. @category Engine */
export interface UnityImport {
    /** files to add to the project's assets (models, textures, material assets), by path */
    assets: Map<string, Uint8Array>;
    prefabs: PrefabDoc[];
    /** things that couldn't be imported, or only in part */
    notes: string[];
}

const COLLIDER_TYPES = ['BoxCollider', 'SphereCollider', 'CapsuleCollider', 'MeshCollider'];

/** A Unity Rigidbody as a `RigidBody` component's fields. */
function unityRigidBody(d: UnityMap): Record<string, unknown> {
    // m_Constraints: 2, 4, 8 freeze position x, y, z; 16, 32, 64 freeze rotation x, y, z
    const constraints = num(d.m_Constraints, 0);
    return {
        type: num(d.m_IsKinematic, 0) ? 'kinematic' : 'dynamic',
        mass: num(d.m_Mass, 1),
        linearDamping: num(d.m_Drag, 0),
        angularDamping: num(d.m_AngularDrag, 0.05),
        gravityScale: num(d.m_UseGravity, 1) ? 1 : 0,
        lockRotationX: (constraints & 16) !== 0,
        lockRotationY: (constraints & 32) !== 0,
        lockRotationZ: (constraints & 64) !== 0,
        ccd: num(d.m_CollisionDetection, 0) > 0,
    };
}

/**
 * A Unity box, sphere or capsule collider as a `Collider` component's fields, in its GameObject's
 * frame: Z mirrored, as everywhere. `folded`: the GameObject's entity was turned half a turn and
 * scaled by this, for its mesh, so the collider is turned back and scaled down to match.
 */
function unityCollider(c: UnityObject, folded: number | null): Record<string, unknown> | null {
    const d = c.data;
    let center = unityPosition(vec3(d.m_Center, [0, 0, 0]));
    let k = 1;
    if (folded) {
        // in the turned entity's frame: x and z flip back (half a turn about Y), sizes shrink
        center = [-center[0], center[1], -center[2]];
        k = 1 / (folded || 1);
    }
    const common = {
        center: { x: center[0] * k, y: center[1] * k, z: center[2] * k },
        sensor: num(d.m_IsTrigger, 0) !== 0,
    };
    if (c.type === 'BoxCollider') {
        const [x, y, z] = vec3(d.m_Size, [1, 1, 1]);
        return { shape: 'box', size: { x: Math.abs(x) * k, y: Math.abs(y) * k, z: Math.abs(z) * k }, ...common };
    }
    if (c.type === 'SphereCollider') {
        const r = num(d.m_Radius, 0.5) * k;
        return { shape: 'sphere', size: { x: 2 * r, y: 2 * r, z: 2 * r }, ...common };
    }
    if (c.type === 'CapsuleCollider') {
        const r = num(d.m_Radius, 0.5) * k;
        const h = num(d.m_Height, 2) * k;
        return { shape: 'capsule', size: { x: 2 * r, y: h, z: 2 * r }, axis: ['x', 'y', 'z'][num(d.m_Direction, 1)] ?? 'y', ...common };
    }
    return null;
}

/**
 * Imports prefabs and models from a Unity package. Each prefab named becomes a prefab, with the
 * models, materials and textures it uses; each model named comes as it is. A prefab's
 * GameObjects become entities, and a GameObject's mesh (MeshFilter and MeshRenderer) a `Model`
 * showing that mesh of its FBX, with its materials. Its colliders become `Collider`s (box,
 * sphere, capsule; a mesh collider takes the shape of its mesh: `hull` if convex, else `mesh`),
 * and its Rigidbody a `RigidBody`. An entity has one `Collider`, so a GameObject's other colliders
 * go on child entities of their own. Unity's other components (lights, scripts…) are skipped, and
 * listed in `notes`.
 *
 * Prefabs made with Unity 2018.3 or later that are copies of a model or of another prefab
 * (nested prefabs and variants) aren't read yet: they're listed in `notes`.
 *
 * @category Engine
 */
export function importUnity(pkg: UnityPackage, choose: { prefabs?: string[]; models?: string[] }): UnityImport {
    const out: UnityImport = { assets: new Map(), prefabs: [], notes: [] };
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const skipped = new Map<string, number>();

    const addFile = (a: UnityAsset): string => {
        const path = unityProjectPath(a.path);
        if (a.bytes) out.assets.set(path, a.bytes);
        return path;
    };
    const texturePath = (guid: string): string | null => {
        const a = pkg.get(guid);
        if (!a || assetKind(a.path) !== 'texture') return null;
        return addFile(a);
    };
    const materials = new Map<string, string | null>();
    const materialPath = (guid: string): string | null => {
        if (materials.has(guid)) return materials.get(guid)!;
        const a = pkg.get(guid);
        let path: string | null = null;
        if (a && extOf(a.path) === '.mat' && a.bytes) {
            const { doc, custom } = unityMaterial(decoder.decode(a.bytes), texturePath);
            path = unityMaterialPath(a.path);
            out.assets.set(path, encoder.encode(JSON.stringify(doc, null, 2) + '\n'));
            if (custom) out.notes.push(`${a.path}: uses a custom shader; imported with its texture and colour only`);
        }
        materials.set(guid, path);
        return path;
    };
    // one material asset for several materials (a mesh with several material slots)
    const slotsPath = (paths: string[], base: string): string => {
        const path = `${base}.materials.material.json`;
        out.assets.set(path, encoder.encode(JSON.stringify(materialDoc({ slots: paths }), null, 2) + '\n'));
        return path;
    };
    const models = new Map<string, { path: string; scale: number; names: Map<string, string> } | null>();
    const modelOf = (guid: string) => {
        if (models.has(guid)) return models.get(guid)!;
        const a = pkg.get(guid);
        const m = a && assetKind(a.path) === 'model'
            ? { path: addFile(a), scale: unityModelScale(a.meta, a.bytes), names: unityModelNames(a.meta) }
            : null;
        models.set(guid, m);
        return m;
    };

    for (const path of choose.models ?? []) {
        const a = [...pkg.values()].find((x) => x.path === path);
        if (a) modelOf(a.guid);
    }

    for (const path of choose.prefabs ?? []) {
        const a = [...pkg.values()].find((x) => x.path === path);
        if (!a?.bytes) continue;
        const name = a.path.replace(/^.*\//, '').replace(/\.prefab$/i, '');
        const objects = parseUnityYaml(decoder.decode(a.bytes));
        const byId = new Map(objects.map((o) => [o.fileId, o]));
        if (objects.some((o) => o.type === 'PrefabInstance' || o.stripped)) {
            out.notes.push(`${a.path}: a nested prefab or variant (Unity 2018.3 or later), not imported yet`);
            continue;
        }
        const transforms = objects.filter((o) => o.type === 'Transform' || o.type === 'RectTransform');
        const root = transforms.find((t) => isNull(ref(t.data.m_Father)));
        if (!root) {
            out.notes.push(`${a.path}: no root object`);
            continue;
        }
        const entities: EntityDoc[] = [];
        let counter = 0;
        const uuid = () => `unity-${name}-${counter++}`;

        const visit = (t: UnityObject, parent: string | null, isRoot: boolean) => {
            const go = byId.get(ref(t.data.m_GameObject).fileId);
            const goData = go?.data ?? {};
            const components = asList(goData.m_Component).map((c) => {
                const m = asMap(c);
                return byId.get(ref(m.component ?? Object.values(m)[0]).fileId);
            }).filter((c): c is UnityObject => !!c);
            const id = uuid();
            const rotation = unityRotation(t.data.m_LocalRotation);
            const doc: EntityDoc = {
                uuid: id,
                name: isRoot ? name : str(goData.m_Name) || 'Object',
                parent,
                position: isRoot ? [0, 0, 0] : unityPosition(vec3(t.data.m_LocalPosition)),
                rotation: eulerOf(rotation),
                scale: vec3(t.data.m_LocalScale, [1, 1, 1]),
                components: {},
            };
            if (num(goData.m_IsActive, 1) === 0) doc.visible = false;
            entities.push(doc);

            // the entity with this GameObject's Model, and the model's scale if that's the
            // GameObject's own entity (turned and scaled: see below)
            let meshDoc: EntityDoc | null = null;
            let folded: number | null = null;
            const filter = components.find((c) => c.type === 'MeshFilter');
            const renderer = components.find((c) => c.type === 'MeshRenderer');
            const children = asList(t.data.m_Children).map((c) => byId.get(ref(c).fileId)).filter((c): c is UnityObject => !!c);
            if (filter) {
                const mesh = ref(filter.data.m_Mesh);
                const model = mesh.guid ? modelOf(mesh.guid) : null;
                if (!model) {
                    out.notes.push(`${a.path}: ${doc.name}'s mesh isn't a model in the package`);
                } else {
                    const part = model.names.get(mesh.fileId) ?? '';
                    if (!part) out.notes.push(`${a.path}: ${doc.name}'s mesh (file ID ${mesh.fileId}) isn't named in ${model.path}'s import settings; showing the whole model`);
                    const mats = asList(renderer?.data.m_Materials).map((m) => ref(m)).map((r) => (r.guid ? materialPath(r.guid) : null));
                    const found = mats.filter((m): m is string => !!m);
                    const material = found.length > 1 ? slotsPath(found, model.path.replace(/\.[^./]+$/, '')) : found[0] ?? '';
                    const component = { model: model.path, part, material, castShadow: num(renderer?.data.m_CastShadows, 1) !== 0, receiveShadow: num(renderer?.data.m_ReceiveShadows, 1) !== 0 };
                    if (!children.length) {
                        // turned half a turn and scaled, here, where it has nothing under it
                        doc.rotation = eulerOf(rotation.clone().multiply(HALF_TURN_Y));
                        doc.scale = doc.scale.map((s) => s * model.scale) as Vec3;
                        doc.components.Model = component;
                        meshDoc = doc;
                        folded = model.scale;
                    } else {
                        // else in an entity of its own, so its children aren't turned and scaled
                        meshDoc = {
                            uuid: uuid(), name: `${doc.name} (mesh)`, parent: id, position: [0, 0, 0],
                            rotation: [0, Math.PI, 0], scale: [model.scale, model.scale, model.scale],
                            components: { Model: component },
                        };
                        entities.push(meshDoc);
                    }
                }
            }
            // physics: the Rigidbody, then each collider (the first on the entity, others on
            // children of their own, as an entity has one Collider)
            const body = components.find((c) => c.type === 'Rigidbody');
            if (body) doc.components.RigidBody = unityRigidBody(body.data);
            let colliders = 0;
            for (const c of components) {
                if (!COLLIDER_TYPES.includes(c.type)) continue;
                if (num(c.data.m_Enabled, 1) === 0) {
                    skipped.set(`${c.type} (turned off)`, (skipped.get(`${c.type} (turned off)`) ?? 0) + 1);
                    continue;
                }
                const mesh = c.type === 'MeshCollider';
                // a mesh collider goes where the mesh is; others are in the GameObject's frame,
                // which is the entity's own unless the mesh was folded into it
                const target = mesh ? meshDoc : doc;
                if (!target) {
                    out.notes.push(`${a.path}: ${doc.name}'s MeshCollider has no mesh beside it; skipped`);
                    continue;
                }
                const collider = mesh ? { shape: num(c.data.m_Convex, 0) ? 'hull' : 'mesh', sensor: num(c.data.m_IsTrigger, 0) !== 0 } : unityCollider(c, folded);
                if (!collider) {
                    skipped.set(c.type, (skipped.get(c.type) ?? 0) + 1);
                    continue;
                }
                if (!('Collider' in target.components)) {
                    target.components.Collider = collider;
                } else {
                    entities.push({
                        uuid: uuid(), name: `${doc.name} (collider ${++colliders + 1})`, parent: target.uuid, position: [0, 0, 0],
                        rotation: [0, 0, 0], scale: [1, 1, 1], components: { Collider: collider },
                    });
                }
            }
            for (const c of components) {
                if (['Transform', 'RectTransform', 'MeshFilter', 'MeshRenderer', 'Rigidbody', ...COLLIDER_TYPES].includes(c.type)) continue;
                skipped.set(c.type, (skipped.get(c.type) ?? 0) + 1);
            }
            for (const child of children) visit(child, id, false);
        };
        visit(root, null, true);
        out.prefabs.push({ format: PREFAB_FORMAT, version: PREFAB_VERSION, name, entities });
    }
    for (const [type, n] of skipped) out.notes.push(`${type === 'MonoBehaviour' ? 'script' : type} components skipped (${n})`);
    return out;
}
