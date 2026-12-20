import {
    AmbientLight, BoxGeometry, BufferGeometry, CapsuleGeometry, ConeGeometry, CylinderGeometry, DirectionalLight,
    HemisphereLight, Mesh as ThreeMesh, MeshStandardMaterial, Object3D, OrthographicCamera, PerspectiveCamera, PlaneGeometry,
    PointLight, SphereGeometry, SpotLight, TorusGeometry, type Light as ThreeLight,
} from 'three';
import type { ThreeEntity } from '../three/ecs';
import { defineComponent } from '../three/schema';
import { ASSET_TYPES } from './assets';
import type { ComponentKind } from './kinds';
import { assetField, mediaKinds, textureAsset } from './media';
import { definePhysics } from './physics';
import type { Runtime } from './runtime';

/*
 * The objects a built-in component makes (a mesh, a light, a camera) are children of its entity,
 * but not entities themselves: they aren't saved, and they're rebuilt from the component when a
 * scene loads. Picking one finds its entity (see `entityOf` in ./three).
 */

const vec = (v: any): [number, number, number] => [Number(v?.x ?? 1), Number(v?.y ?? 1), Number(v?.z ?? 1)];

/* ── Mesh ──────────────────────────────────────────────────────── */

/** The shapes the built-in `Mesh` component can make. @category Engine */
export const MESH_SHAPES = ['box', 'sphere', 'cylinder', 'cone', 'capsule', 'torus', 'plane'] as const;

/**
 * The fields of a built-in `Mesh` component.
 *
 * @category Engine
 */
export interface MeshComponent {
    shape: (typeof MESH_SHAPES)[number];
    /** width, height, depth; a sphere's diameter is `size.x`, a plane lies flat (x by z) */
    size: { x: number; y: number; z: number };
    color: string;
    /** an image asset, multiplied by `color`; `''`: none */
    texture: string;
    roughness: number;
    metalness: number;
    castShadow: boolean;
    receiveShadow: boolean;
}

function meshGeometry(m: MeshComponent): BufferGeometry {
    const [x, y, z] = vec(m.size);
    switch (m.shape) {
        case 'sphere': return new SphereGeometry(x / 2, 32, 16);
        case 'cylinder': return new CylinderGeometry(x / 2, x / 2, y, 32);
        case 'cone': return new ConeGeometry(x / 2, y, 32);
        case 'capsule': return new CapsuleGeometry(x / 2, Math.max(0, y - x), 8, 16);
        case 'torus': return new TorusGeometry(x / 2, x / 8, 16, 48);
        case 'plane': return new PlaneGeometry(x, z).rotateX(-Math.PI / 2);
        default: return new BoxGeometry(x, y, z);
    }
}

const meshes = new WeakMap<object, ThreeMesh<BufferGeometry, MeshStandardMaterial>>();

function syncMaterial(runtime: Runtime, mesh: ThreeMesh<BufferGeometry, MeshStandardMaterial>, m: MeshComponent): void {
    mesh.material.color.set(m.color);
    const texture = m.texture ? textureAsset(runtime, m.texture) : null;
    if (mesh.material.map !== texture) {
        mesh.material.map = texture;
        mesh.material.needsUpdate = true;
    }
    mesh.material.roughness = m.roughness;
    mesh.material.metalness = m.metalness;
    mesh.castShadow = m.castShadow;
    mesh.receiveShadow = m.receiveShadow;
}

function meshKind(runtime: Runtime): ComponentKind<MeshComponent> {
    const type = defineComponent('Mesh', {
        shape: { type: 'enum', options: MESH_SHAPES, default: 'box' },
        size: { type: 'vec3', default: { x: 1, y: 1, z: 1 } },
        color: { type: 'color', default: '#cccccc' },
        texture: assetField(ASSET_TYPES.texture),
        roughness: { type: 'number', default: 0.6, min: 0, max: 1, step: 0.05 },
        metalness: { type: 'number', default: 0, min: 0, max: 1, step: 0.05 },
        castShadow: { type: 'boolean', default: true },
        receiveShadow: { type: 'boolean', default: true },
    }, null) as any;
    // a texture asset replaced or removed: every mesh picks the new one up
    const running = new Set<object>();
    runtime.assets.onChange(() => {
        for (const m of running) {
            const mesh = meshes.get(m);
            if (mesh) syncMaterial(runtime, mesh, m as MeshComponent);
        }
    });
    return {
        type,
        origin: 'builtin',
        description: 'A shape with a material: box, sphere, cylinder, cone, capsule, torus or plane.',
        start(entity, m) {
            const mesh = new ThreeMesh(meshGeometry(m), new MeshStandardMaterial());
            mesh.name = 'Mesh';
            syncMaterial(runtime, mesh, m);
            meshes.set(m, mesh);
            running.add(m);
            entity.add(mesh);
        },
        changed(_entity, m, _ctx, field) {
            const mesh = meshes.get(m);
            if (!mesh) return;
            if (field === undefined || field === 'shape' || field === 'size') {
                mesh.geometry.dispose();
                mesh.geometry = meshGeometry(m);
            }
            syncMaterial(runtime, mesh, m);
        },
        stop(_entity, m) {
            const mesh = meshes.get(m);
            if (!mesh) return;
            mesh.removeFromParent();
            mesh.geometry.dispose();
            mesh.material.dispose();
            meshes.delete(m);
            running.delete(m);
        },
    };
}

/** The three.js mesh a `Mesh` component made, while it runs. @category Engine */
export function meshOf(component: object): ThreeMesh | undefined {
    return meshes.get(component);
}

/* ── Light ─────────────────────────────────────────────────────── */

/** The kinds of light the built-in `Light` component can be. @category Engine */
export const LIGHT_KINDS = ['directional', 'point', 'spot', 'ambient', 'hemisphere'] as const;

/**
 * The fields of a built-in `Light` component. Directional and spot lights shine along the entity's
 * -Z axis: rotate the entity to aim them.
 *
 * @category Engine
 */
export interface LightComponent {
    kind: (typeof LIGHT_KINDS)[number];
    color: string;
    /** the hemisphere light's ground colour */
    groundColor: string;
    intensity: number;
    /** how far a point or spot light reaches; 0: no limit */
    range: number;
    /** a spot light's cone, in degrees */
    angle: number;
    castShadow: boolean;
}

const lights = new WeakMap<object, ThreeLight>();

function makeLight(l: LightComponent): ThreeLight {
    switch (l.kind) {
        case 'point': return new PointLight();
        case 'spot': return new SpotLight();
        case 'ambient': return new AmbientLight();
        case 'hemisphere': return new HemisphereLight();
        default: return new DirectionalLight();
    }
}

function syncLight(light: ThreeLight, l: LightComponent): void {
    light.color.set(l.color);
    light.intensity = l.intensity;
    if (light instanceof HemisphereLight) light.groundColor.set(l.groundColor);
    if (light instanceof PointLight || light instanceof SpotLight) light.distance = l.range;
    if (light instanceof SpotLight) light.angle = (Math.min(Math.max(l.angle, 1), 89) * Math.PI) / 180;
    light.castShadow = l.castShadow && !(light instanceof AmbientLight || light instanceof HemisphereLight);
}

function lightKind(runtime: Runtime): ComponentKind<LightComponent> {
    const type = defineComponent('Light', {
        kind: { type: 'enum', options: LIGHT_KINDS, default: 'directional' },
        color: { type: 'color', default: '#ffffff' },
        groundColor: { type: 'color', default: '#444444', showIf: (l: LightComponent) => l.kind === 'hemisphere' },
        intensity: { type: 'number', default: 1, min: 0, step: 0.1 },
        range: { type: 'number', default: 0, min: 0, step: 0.5, showIf: (l: LightComponent) => l.kind === 'point' || l.kind === 'spot' },
        angle: { type: 'number', default: 30, min: 1, max: 89, step: 1, showIf: (l: LightComponent) => l.kind === 'spot' },
        castShadow: { type: 'boolean', default: false },
    }, null) as any;

    const build = (entity: ThreeEntity, l: LightComponent) => {
        const light = makeLight(l);
        light.name = 'Light';
        // directional and spot lights aim at their target: one unit along the entity's -Z
        if (light instanceof DirectionalLight || light instanceof SpotLight) {
            light.target = new Object3D();
            light.target.position.set(0, 0, -1);
            light.add(light.target);
        }
        syncLight(light, l);
        lights.set(l, light);
        entity.add(light);
    };
    const remove = (l: LightComponent) => {
        const light = lights.get(l);
        if (!light) return;
        light.removeFromParent();
        light.dispose();
        lights.delete(l);
    };

    return {
        type,
        origin: 'builtin',
        description: 'A light: directional, point, spot, ambient or hemisphere.',
        start: build,
        changed(entity, l, _ctx, field) {
            const light = lights.get(l);
            if (!light) return;
            if (field === undefined || field === 'kind') {
                remove(l);
                build(entity, l);
            } else {
                syncLight(light, l);
            }
        },
        stop: (_e, l) => remove(l),
    };
}

/* ── Camera ────────────────────────────────────────────────────── */

/**
 * The fields of a built-in `Camera` component: the game's camera. It looks along the entity's -Z
 * axis. The player looks through the first running camera marked `primary`.
 *
 * @category Engine
 */
export interface CameraComponent {
    projection: 'perspective' | 'orthographic';
    /** vertical field of view, degrees */
    fov: number;
    /** an orthographic camera's height, in world units */
    size: number;
    near: number;
    far: number;
    primary: boolean;
}

const cameras = new WeakMap<object, PerspectiveCamera | OrthographicCamera>();
const cameraEntities = new Map<Runtime, Set<ThreeEntity>>();

function makeCamera(c: CameraComponent): PerspectiveCamera | OrthographicCamera {
    const cam = c.projection === 'orthographic' ? new OrthographicCamera() : new PerspectiveCamera();
    cam.name = 'Camera';
    return cam;
}

function syncCamera(cam: PerspectiveCamera | OrthographicCamera, c: CameraComponent, aspect = 1): void {
    cam.near = c.near;
    cam.far = c.far;
    if (cam instanceof PerspectiveCamera) {
        cam.fov = c.fov;
        cam.aspect = aspect;
    } else {
        const h = c.size / 2;
        cam.top = h;
        cam.bottom = -h;
        cam.left = -h * aspect;
        cam.right = h * aspect;
    }
    cam.updateProjectionMatrix();
}

function cameraKind(runtime: Runtime): ComponentKind<CameraComponent> {
    const type = defineComponent('Camera', {
        projection: { type: 'enum', options: ['perspective', 'orthographic'], default: 'perspective' },
        fov: { type: 'number', default: 60, min: 1, max: 170, step: 1, showIf: (c: CameraComponent) => c.projection === 'perspective' },
        size: { type: 'number', default: 10, min: 0.01, step: 0.5, showIf: (c: CameraComponent) => c.projection === 'orthographic' },
        near: { type: 'number', default: 0.1, min: 0.001, step: 0.1 },
        far: { type: 'number', default: 1000, min: 0.01, step: 10 },
        primary: { type: 'boolean', default: true },
    }, null) as any;

    const entities = new Set<ThreeEntity>();
    cameraEntities.set(runtime, entities);
    const build = (entity: ThreeEntity, c: CameraComponent) => {
        const cam = makeCamera(c);
        syncCamera(cam, c);
        cameras.set(c, cam);
        entity.add(cam);
        entities.add(entity);
    };
    const remove = (entity: ThreeEntity, c: CameraComponent) => {
        cameras.get(c)?.removeFromParent();
        cameras.delete(c);
        entities.delete(entity);
    };

    return {
        type,
        origin: 'builtin',
        description: "The game's camera, looking along the entity's -Z axis.",
        start: build,
        changed(entity, c, _ctx, field) {
            const cam = cameras.get(c);
            if (!cam) return;
            if (field === undefined || field === 'projection') {
                remove(entity, c);
                build(entity, c);
            } else {
                syncCamera(cam, c, cam instanceof PerspectiveCamera ? cam.aspect : 1);
            }
        },
        stop: remove,
    };
}

/**
 * The camera the game looks through: the first running `Camera` component marked `primary` (or
 * the first running one), with its projection set for `aspect` (width / height). Null if the scene
 * has no camera.
 *
 * @category Engine
 */
export function activeCamera(runtime: Runtime, aspect = 1): PerspectiveCamera | OrthographicCamera | null {
    const entities = cameraEntities.get(runtime);
    if (!entities) return null;
    let pick: { cam: PerspectiveCamera | OrthographicCamera; c: CameraComponent } | null = null;
    for (const e of entities) {
        const c = e.userData.components.Camera as CameraComponent | undefined;
        const cam = c && cameras.get(c);
        if (!c || !cam) continue;
        if (c.primary) {
            pick = { cam, c };
            break;
        }
        pick ??= { cam, c };
    }
    if (!pick) return null;
    syncCamera(pick.cam, pick.c, aspect);
    return pick.cam;
}

/* ── all of them ───────────────────────────────────────────────── */

/**
 * Defines the built-in components in a runtime: `Mesh`, `Light`, `Camera`, `Model`, `Audio`, and
 * physics' `RigidBody` and `Collider` (see {@link definePhysics}).
 *
 * @category Engine
 */
export function defineBuiltins(runtime: Runtime): ComponentKind[] {
    const kinds = [meshKind(runtime), lightKind(runtime), cameraKind(runtime), ...mediaKinds(runtime, (r) => activeCamera(r)), ...definePhysics(runtime)];
    return kinds.map((k) => runtime.define(k as ComponentKind));
}
