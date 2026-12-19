// A small .unitypackage laid out like a Synty pack from 2018: an FBX model, a texture, a
// Standard-shader material and an old-format prefab (a root with the mesh, and a child with a
// collider), each in a folder named by its GUID with pathname, asset and asset.meta.
import { triangleFbx, tinyTga } from './gltf-fixture';

export const GUIDS = {
    model: '0123456789abcdef0123456789abcdef',
    texture: '11111111111111111111111111111111',
    material: '22222222222222222222222222222222',
    prefab: '33333333333333333333333333333333',
    scene: '44444444444444444444444444444444',
    folder: '55555555555555555555555555555555',
};

/** the FBX, in centimetres (Unity imports it at 1/100) */
export const fbxInCm = () => triangleFbx().replace('Objects:  {', `GlobalSettings:  {
	Version: 1000
	Properties70:  {
		P: "UnitScaleFactor", "double", "Number", "",1
	}
}
Objects:  {`);

const MODEL_META = `fileFormatVersion: 2
guid: ${GUIDS.model}
timeCreated: 1522892194
licenseType: Store
ModelImporter:
  serializedVersion: 22
  fileIDToRecycleName:
    100000: //RootNode
    400000: Tri
    2300000: Tri
    3300000: Tri
    4300000: Tri
  materials:
    importMaterials: 0
  meshes:
    globalScale: 1
    useFileScale: 1
`;

export const MATERIAL = `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!21 &2100000
Material:
  serializedVersion: 6
  m_ObjectHideFlags: 0
  m_PrefabParentObject: {fileID: 0}
  m_PrefabInternal: {fileID: 0}
  m_Name: Atlas_Mat
  m_Shader: {fileID: 46, guid: 0000000000000000f000000000000000, type: 0}
  m_ShaderKeywords: _ALPHATEST_ON _EMISSION
  m_LightmapFlags: 4
  m_EnableInstancingVariants: 0
  m_DoubleSidedGI: 0
  m_CustomRenderQueue: 2450
  stringTagMap:
    RenderType: TransparentCutout
  disabledShaderPasses: []
  m_SavedProperties:
    serializedVersion: 3
    m_TexEnvs:
    - _BumpMap:
        m_Texture: {fileID: 0}
        m_Scale: {x: 1, y: 1}
        m_Offset: {x: 0, y: 0}
    - _EmissionMap:
        m_Texture: {fileID: 2800000, guid: ${GUIDS.texture}, type: 3}
        m_Scale: {x: 1, y: 1}
        m_Offset: {x: 0, y: 0}
    - _MainTex:
        m_Texture: {fileID: 2800000, guid: ${GUIDS.texture}, type: 3}
        m_Scale: {x: 1, y: 1}
        m_Offset: {x: 0, y: 0}
    m_Floats:
    - _Cutoff: 0.4
    - _Glossiness: 0.25
    - _Metallic: 0
    - _Mode: 1
    m_Colors:
    - _Color: {r: 1, g: 0.5, b: 0, a: 1}
    - _EmissionColor: {r: 2, g: 2, b: 0, a: 1}
`;

export const PREFAB = `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!1001 &100100000
Prefab:
  m_ObjectHideFlags: 1
  serializedVersion: 2
  m_Modification:
    m_TransformParent: {fileID: 0}
    m_Modifications: []
    m_RemovedComponents: []
  m_ParentPrefab: {fileID: 0}
  m_RootGameObject: {fileID: 1000010000000001}
  m_IsPrefabParent: 1
--- !u!1 &1000010000000001
GameObject:
  m_ObjectHideFlags: 0
  m_PrefabParentObject: {fileID: 0}
  m_PrefabInternal: {fileID: 100100000}
  serializedVersion: 5
  m_Component:
  - component: {fileID: 4000010000000001}
  - component: {fileID: 3300010000000001}
  - component: {fileID: 2300010000000001}
  m_Layer: 0
  m_Name: SM_Prop_Crate_01
  m_TagString: Untagged
  m_Icon: {fileID: 0}
  m_NavMeshLayer: 0
  m_StaticEditorFlags: 0
  m_IsActive: 1
--- !u!1 &1000010000000002
GameObject:
  m_ObjectHideFlags: 0
  serializedVersion: 5
  m_Component:
  - component: {fileID: 4000010000000002}
  - component: {fileID: 6500010000000002}
  m_Layer: 0
  m_Name: Collider
  m_IsActive: 0
--- !u!4 &4000010000000001
Transform:
  m_ObjectHideFlags: 1
  m_PrefabParentObject: {fileID: 0}
  m_PrefabInternal: {fileID: 100100000}
  m_GameObject: {fileID: 1000010000000001}
  m_LocalRotation: {x: -0.7071068, y: 0, z: 0, w: 0.7071068}
  m_LocalPosition: {x: 5, y: 6, z: 7}
  m_LocalScale: {x: 2, y: 2, z: 2}
  m_Children:
  - {fileID: 4000010000000002}
  m_Father: {fileID: 0}
  m_RootOrder: 0
  m_LocalEulerAnglesHint: {x: -90, y: 0, z: 0}
--- !u!4 &4000010000000002
Transform:
  m_ObjectHideFlags: 1
  m_GameObject: {fileID: 1000010000000002}
  m_LocalRotation: {x: 0, y: 0, z: 0, w: 1}
  m_LocalPosition: {x: 1, y: 2, z: 3}
  m_LocalScale: {x: 1, y: 1, z: 1}
  m_Children: []
  m_Father: {fileID: 4000010000000001}
  m_RootOrder: 0
--- !u!23 &2300010000000001
MeshRenderer:
  m_ObjectHideFlags: 1
  m_GameObject: {fileID: 1000010000000001}
  m_Enabled: 1
  m_CastShadows: 1
  m_ReceiveShadows: 0
  m_Materials:
  - {fileID: 2100000, guid: ${GUIDS.material}, type: 2}
  m_StaticBatchInfo:
    firstSubMesh: 0
    subMeshCount: 0
--- !u!33 &3300010000000001
MeshFilter:
  m_ObjectHideFlags: 1
  m_GameObject: {fileID: 1000010000000001}
  m_Mesh: {fileID: 4300000, guid: ${GUIDS.model}, type: 3}
--- !u!65 &6500010000000002
BoxCollider:
  m_ObjectHideFlags: 1
  m_GameObject: {fileID: 1000010000000002}
  m_Enabled: 1
  m_Size: {x: 1, y: 1, z: 1}
`;

const META = (guid: string, importer: string) => `fileFormatVersion: 2\nguid: ${guid}\ntimeCreated: 1522892194\nlicenseType: Store\n${importer}:\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n`;

/** the package's files, by tar path */
export function unityPackageFiles(): Map<string, Uint8Array> {
    const t = (s: string) => new TextEncoder().encode(s);
    const files = new Map<string, Uint8Array>();
    const add = (guid: string, path: string, asset: Uint8Array | null, meta: string) => {
        // (Unity writes pathname without a newline at the end)
        files.set(`${guid}/pathname`, t(path));
        if (asset) files.set(`${guid}/asset`, asset);
        files.set(`${guid}/asset.meta`, t(meta));
    };
    add(GUIDS.model, 'Assets/PolygonTest/Models/SM_Prop_Crate_01.fbx', t(fbxInCm()), MODEL_META);
    add(GUIDS.texture, 'Assets/PolygonTest/Textures/Atlas_01.tga', tinyTga(), META(GUIDS.texture, 'TextureImporter'));
    add(GUIDS.material, 'Assets/PolygonTest/Materials/Atlas_Mat.mat', t(MATERIAL), META(GUIDS.material, 'NativeFormatImporter'));
    add(GUIDS.prefab, 'Assets/PolygonTest/Prefabs/SM_Prop_Crate_01.prefab', t(PREFAB), META(GUIDS.prefab, 'NativeFormatImporter'));
    add(GUIDS.scene, 'Assets/PolygonTest/Scenes/Demo.unity', t('%YAML 1.1\n'), META(GUIDS.scene, 'DefaultImporter'));
    add(GUIDS.folder, 'Assets/PolygonTest/Textures', null, META(GUIDS.folder, 'DefaultImporter'));
    return files;
}

/** a tar archive of files (ustar headers; long names in a GNU 'L' record) */
export function tar(files: Map<string, Uint8Array>): Uint8Array {
    const blocks: Uint8Array[] = [];
    const header = (name: string, size: number, type: string) => {
        const h = new Uint8Array(512);
        const put = (at: number, s: string) => h.set(new TextEncoder().encode(s), at);
        put(0, name.slice(0, 99));
        put(100, '0000644\0');
        put(108, '0000000\0');
        put(116, '0000000\0');
        put(124, size.toString(8).padStart(11, '0') + '\0');
        put(136, '00000000000\0');
        put(148, '        ');
        put(156, type);
        put(257, 'ustar\0');
        put(263, '00');
        let sum = 0;
        for (const b of h) sum += b;
        put(148, sum.toString(8).padStart(6, '0') + '\0 ');
        return h;
    };
    const pad = (n: number) => new Uint8Array((512 - (n % 512)) % 512);
    for (const [name, data] of files) {
        if (name.length > 99) {
            const long = new TextEncoder().encode(name + '\0');
            blocks.push(header('././@LongLink', long.length, 'L'), long, pad(long.length));
        }
        blocks.push(header(name, data.length, '0'), data, pad(data.length));
    }
    blocks.push(new Uint8Array(1024));
    const out = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of blocks) { out.set(b, at); at += b.length; }
    return out;
}

/** the package, gzipped, as Unity writes it */
export async function unityPackageBytes(): Promise<Uint8Array> {
    const stream = new Blob([tar(unityPackageFiles()) as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}
