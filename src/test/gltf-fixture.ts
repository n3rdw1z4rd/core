// A tiny glTF model for tests: one triangle, its vertices in a .bin, and an animation clip.

/** A one-triangle glTF, with its vertices in a separate .bin, and one animation clip ("Bob"). */
export function triangleGltf(bin = 'tri.bin'): { gltf: string; bin: Uint8Array } {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const times = new Float32Array([0, 1]);
    const moves = new Float32Array([0, 0, 0, 0, 1, 0]);
    const bytes = new Uint8Array(positions.byteLength + times.byteLength + moves.byteLength);
    bytes.set(new Uint8Array(positions.buffer), 0);
    bytes.set(new Uint8Array(times.buffer), 36);
    bytes.set(new Uint8Array(moves.buffer), 44);
    const gltf = {
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0, name: 'Tri' }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        buffers: [{ uri: bin, byteLength: bytes.byteLength }],
        bufferViews: [
            { buffer: 0, byteOffset: 0, byteLength: 36 },
            { buffer: 0, byteOffset: 36, byteLength: 8 },
            { buffer: 0, byteOffset: 44, byteLength: 24 },
        ],
        accessors: [
            { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
            { bufferView: 1, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
            { bufferView: 2, componentType: 5126, count: 2, type: 'VEC3' },
        ],
        animations: [{ name: 'Bob', channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }], samplers: [{ input: 1, output: 2 }] }],
    };
    return { gltf: JSON.stringify(gltf), bin: bytes };
}

// three's FileLoader (a .gltf's .bin) reports progress with ProgressEvent, which Node lacks
(globalThis as any).ProgressEvent ??= class ProgressEvent extends Event {
    lengthComputable: boolean; loaded: number; total: number;
    constructor(type: string, init: { lengthComputable?: boolean; loaded?: number; total?: number } = {}) {
        super(type);
        this.lengthComputable = !!init.lengthComputable;
        this.loaded = init.loaded ?? 0;
        this.total = init.total ?? 0;
    }
};

/** The same triangle as one .glb file. */
export function triangleGlb(): Uint8Array {
    const { gltf, bin } = triangleGltf();
    const doc = JSON.parse(gltf);
    delete doc.buffers[0].uri;
    const pad = (n: number) => (n + 3) & ~3;
    const json = new TextEncoder().encode(JSON.stringify(doc));
    const jsonLen = pad(json.length);
    const binLen = pad(bin.length);
    const out = new Uint8Array(12 + 8 + jsonLen + 8 + binLen);
    const v = new DataView(out.buffer);
    v.setUint32(0, 0x46546c67, true); // glTF
    v.setUint32(4, 2, true);
    v.setUint32(8, out.length, true);
    v.setUint32(12, jsonLen, true);
    v.setUint32(16, 0x4e4f534a, true); // JSON
    out.fill(0x20, 20, 20 + jsonLen);
    out.set(json, 20);
    const at = 20 + jsonLen;
    v.setUint32(at, binLen, true);
    v.setUint32(at + 4, 0x004e4942, true); // BIN
    out.set(bin, at + 8);
    return out;
}

/**
 * A one-triangle model as an ASCII FBX 7.4 file: a mesh "Tri" at y = 2, with no material (the
 * loader gives it a default one).
 */
export function triangleFbx(): string {
    return `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXHeaderVersion: 1003
	FBXVersion: 7400
}
Objects:  {
	Geometry: 100, "Geometry::Tri", "Mesh" {
		Vertices: *9 {
			a: 0,0,0,1,0,0,0,1,0
		}
		PolygonVertexIndex: *3 {
			a: 0,1,-3
		}
		GeometryVersion: 124
	}
	Model: 200, "Model::Tri", "Mesh" {
		Version: 232
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",0,2,0
		}
	}
}
Connections:  {
	C: "OO",200,0
	C: "OO",100,200
}
`;
}

/** A 2×2 uncompressed 24-bit TGA image: red, green, blue and white pixels. */
export function tinyTga(): Uint8Array {
    const header = [0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 24, 0];
    // BGR, bottom row first
    const pixels = [0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255];
    return new Uint8Array([...header, ...pixels]);
}
