import {
    Box3, DirectionalLight, HemisphereLight, PerspectiveCamera, PMREMGenerator, Scene, Sphere, Vector3, WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DoubleSide, Triangle, type BufferGeometry, type Material, type Mesh, type Object3D, type Side, type Texture } from 'three';
import type { ModelDoc } from './model';

/** the longest a picture waits for the model's textures to arrive */
const TEXTURE_WAIT_MS = 4000;

/** whether a texture's picture has arrived (textures from files load after the model does) */
const arrived = (t: Texture) => {
    const image = t.image as { complete?: boolean; data?: unknown } | undefined | null;
    if (!image) return false;
    // an <img> says when it's loaded; a TGA's DataTexture has no data until then
    if (typeof image.complete === 'boolean' && !image.complete) return false;
    if ('data' in image && !image.data) return false;
    // (and a texture is only uploaded once it's marked as changed)
    return t.version > 0;
};

/**
 * Which way along Z the model's faces mostly point: +1 or -1, by area (a sample of the faces, on
 * a big model). A closed model points both ways alike: +1, the front as glTF has it. Unity's
 * prefabs, mirrored into three's space, face -Z.
 */
export function facing(root: Object3D, sample = 20000): 1 | -1 {
    let sum = 0;
    let area = 0;
    const tri = new Triangle();
    const n = new Vector3();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh || !mesh.visible) return;
        const g = mesh.geometry as BufferGeometry;
        const pos = g.getAttribute('position');
        if (!pos) return;
        const index = g.index;
        const count = (index ? index.count : pos.count) / 3;
        const step = Math.max(1, Math.floor(count / sample));
        const at = (k: number) => (index ? index.getX(k) : k);
        for (let t = 0; t < count; t += step) {
            tri.a.fromBufferAttribute(pos, at(t * 3)).applyMatrix4(mesh.matrixWorld);
            tri.b.fromBufferAttribute(pos, at(t * 3 + 1)).applyMatrix4(mesh.matrixWorld);
            tri.c.fromBufferAttribute(pos, at(t * 3 + 2)).applyMatrix4(mesh.matrixWorld);
            // (the cross product: its length is twice the area, so the sum is weighted by area)
            n.subVectors(tri.c, tri.b).cross(tri.a.clone().sub(tri.b));
            sum += n.z * step;
            area += n.length() * step;
        }
    });
    // (most of it: a closed model's faces cancel out, give or take)
    return sum < -0.25 * area ? -1 : 1;
}

/** Waits (a while at most) for the pictures of the model's textures to arrive. */
export async function texturesArrived(root: Object3D, ms = TEXTURE_WAIT_MS): Promise<void> {
    const textures = new Set<Texture>();
    root.traverse((o) => {
        const m = (o as Mesh).material as Material | Material[] | undefined;
        for (const mat of m ? (Array.isArray(m) ? m : [m]) : []) {
            for (const v of Object.values(mat)) if ((v as Texture | null)?.isTexture) textures.add(v as Texture);
        }
    });
    const end = Date.now() + ms;
    while ([...textures].some((t) => !arrived(t)) && Date.now() < end) await new Promise((r) => setTimeout(r, 30));
}

/** How big the Asset Library's thumbnails are, in pixels (square; drawn at about half that). */
export const THUMBNAIL_SIZE = 256;
/** a fresh WebGL context after this many, so what the models put on the GPU is let go */
const RENDERS_PER_CONTEXT = 24;

/**
 * Draws models as small pictures for the Asset Library: from the front and a little above and to
 * the side, lit as the modeler's view is, on a clear background. One WebGL context at a time,
 * made again every few pictures (dropping it lets go of everything the models put on the GPU,
 * without touching objects the open model may share). Needs a browser with WebGL.
 *
 * @category Modeler
 */
export class ThumbnailRenderer {
    private renderer: WebGLRenderer | null = null;
    private scene: Scene | null = null;
    private renders = 0;
    private readonly camera = new PerspectiveCamera(30, 1, 0.01, 1e5);

    constructor(readonly size = THUMBNAIL_SIZE) {}

    private ready(): { renderer: WebGLRenderer; scene: Scene } {
        if (this.renderer && this.renders >= RENDERS_PER_CONTEXT) this.release();
        if (!this.renderer || !this.scene) {
            const renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
            renderer.setPixelRatio(1);
            renderer.setSize(this.size, this.size, false);
            renderer.setClearColor(0x000000, 0);
            const scene = new Scene();
            const pmrem = new PMREMGenerator(renderer);
            scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
            scene.environmentIntensity = 0.6;
            pmrem.dispose();
            const sun = new DirectionalLight(0xffffff, 1.6);
            sun.position.set(3, 5, 4);
            scene.add(sun, new HemisphereLight(0xdde6ff, 0x30333a, 0.5));
            this.renderer = renderer;
            this.scene = scene;
            this.renders = 0;
        }
        return { renderer: this.renderer, scene: this.scene };
    }

    /** A picture of the model, as a PNG (or WebP, where the browser writes it). */
    async render(doc: ModelDoc): Promise<Blob> {
        await texturesArrived(doc.root);
        const { renderer, scene } = this.ready();
        this.renders++;
        const root = doc.root;
        const parent = root.parent;
        scene.add(root);
        try {
            root.updateMatrixWorld(true);
            const box = new Box3().expandByObject(root, true);
            const sphere = box.isEmpty() ? new Sphere(new Vector3(), 1) : box.getBoundingSphere(new Sphere());
            const radius = Math.max(sphere.radius, 1e-3);
            // from the front (the side its faces point to), a little to the right and above, at a
            // distance that fits it all
            const distance = (radius / Math.sin((this.camera.fov * Math.PI) / 360)) * 1.02;
            const front = facing(root);
            const dir = new Vector3(0.55 * front, 0.45, front).normalize();
            this.camera.position.copy(sphere.center).addScaledVector(dir, distance);
            this.camera.near = Math.max(distance - radius * 2, distance / 1e4);
            this.camera.far = distance + radius * 2;
            this.camera.lookAt(sphere.center);
            this.camera.updateProjectionMatrix();
            // both sides of each face, for planes and leaves seen from behind (put back after)
            const sides = new Map<Material, Side>();
            root.traverse((o) => {
                const m = (o as Mesh).material as Material | Material[] | undefined;
                for (const mat of m ? (Array.isArray(m) ? m : [m]) : []) if (!sides.has(mat)) { sides.set(mat, mat.side); mat.side = DoubleSide; }
            });
            try {
                renderer.render(scene, this.camera);
            } finally {
                for (const [mat, side] of sides) mat.side = side;
            }
            const canvas = renderer.domElement;
            return await new Promise<Blob>((resolve, reject) => canvas.toBlob(
                (b) => (b ? resolve(b) : reject(new Error('the thumbnail could not be written'))), 'image/webp', 0.85,
            ));
        } finally {
            scene.remove(root);
            parent?.add(root);
        }
    }

    /** Lets go of the WebGL context, until the next picture. */
    release(): void {
        if (!this.renderer) return;
        this.scene?.environment?.dispose();
        this.renderer.dispose();
        this.renderer.forceContextLoss();
        this.renderer = null;
        this.scene = null;
    }
}
