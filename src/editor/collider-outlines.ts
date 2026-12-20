import {
    BoxGeometry, BufferGeometry, CapsuleGeometry, ConeGeometry, CylinderGeometry, EdgesGeometry, Float32BufferAttribute, LineBasicMaterial,
    LineSegments, Scene, SphereGeometry,
} from 'three';
import { colliderFrame, colliderGeometry, colliderSize, type ColliderComponent } from '../engine/physics';
import type { Runtime } from '../engine/runtime';
import type { ThreeEntity } from '../three/ecs';

/**
 * The editor's outlines of colliders: a wireframe of each `Collider`'s shape, where physics will
 * put it, drawn over the scene while editing. Shapes are rebuilt only when their size changes.
 */
export class ColliderOutlines {
    readonly scene = new Scene();
    private readonly solid = new LineBasicMaterial({ color: 0x57d38c, transparent: true, opacity: 0.85, depthTest: true });
    private readonly sensor = new LineBasicMaterial({ color: 0xe6c84f, transparent: true, opacity: 0.85, depthTest: true });
    private readonly lines = new Map<ThreeEntity, { line: LineSegments; key: string }>();
    private last: Runtime | null = null;

    /** `runtime`: the runtime to outline, read each time (an editor's changes when a project opens) */
    constructor(private readonly current: () => Runtime) {}

    private get runtime(): Runtime {
        return this.current();
    }

    /** Brings the outlines up to date with the world's colliders. */
    sync(): void {
        const seen = new Set<ThreeEntity>();
        // another project, another runtime: start again
        if (this.runtime !== this.last) {
            this.clear();
            this.last = this.runtime;
        }
        for (const entity of this.runtime.world.query('Collider')) {
            const c = entity.userData.components.Collider as unknown as ColliderComponent;
            const { position, quaternion, scale } = colliderFrame(entity, c);
            const dims = colliderSize(c, scale);
            const mesh = c.shape === 'hull' || c.shape === 'mesh';
            // (a mesh shape's key changes with the entity's meshes: their count is cheap to watch)
            const key = mesh ? `${c.shape}:${scale.toArray().map((n) => n.toFixed(4))}:${meshCount(entity)}` : dims ? `${c.shape}:${dims.size.toArray().map((n) => n.toFixed(4))}:${dims.radius.toFixed(4)}` : '';
            let entry = this.lines.get(entity);
            if (entry && entry.key !== key) {
                entry.line.geometry.dispose();
                entry.line.removeFromParent();
                this.lines.delete(entity);
                entry = undefined;
            }
            if (!key) continue;
            if (!entry) {
                const geometry = mesh ? meshOutline(entity, this.runtime) : primitiveOutline(c.shape, dims!);
                if (!geometry) continue;
                entry = { line: new LineSegments(geometry, this.solid), key };
                this.lines.set(entity, entry);
                this.scene.add(entry.line);
            }
            seen.add(entity);
            entry.line.material = c.sensor ? this.sensor : this.solid;
            entry.line.position.copy(position);
            entry.line.quaternion.copy(quaternion);
            entry.line.visible = isShown(entity);
        }
        for (const [entity, entry] of this.lines) {
            if (seen.has(entity)) continue;
            entry.line.geometry.dispose();
            entry.line.removeFromParent();
            this.lines.delete(entity);
        }
    }

    /** How many outlines there are (for tests). */
    get size(): number {
        return this.lines.size;
    }

    private clear(): void {
        for (const { line } of this.lines.values()) {
            line.geometry.dispose();
            line.removeFromParent();
        }
        this.lines.clear();
    }

    dispose(): void {
        this.clear();
        this.solid.dispose();
        this.sensor.dispose();
    }
}

function isShown(entity: ThreeEntity): boolean {
    for (let o: ThreeEntity['parent'] = entity; o; o = o.parent) if (!o.visible) return false;
    return true;
}

function meshCount(entity: ThreeEntity): number {
    let n = 0;
    entity.traverse((o) => { if ((o as { isMesh?: boolean }).isMesh) n++; });
    return n;
}

function primitiveOutline(shape: ColliderComponent['shape'], dims: NonNullable<ReturnType<typeof colliderSize>>): BufferGeometry {
    const { size, radius: r, length } = dims;
    switch (shape) {
        case 'sphere': return wire(new SphereGeometry(r, 16, 8));
        case 'capsule': return wire(new CapsuleGeometry(r, Math.max(0, length - 2 * r), 4, 12));
        case 'cylinder': return wire(new CylinderGeometry(r, r, length, 16, 1));
        case 'cone': return wire(new ConeGeometry(r, length, 16, 1));
        default: {
            const box = new BoxGeometry(size.x, size.y, size.z);
            const edges = new EdgesGeometry(box);
            box.dispose();
            return edges;
        }
    }
}

/** rings and meridians: the edges between faces, without each quad's diagonal */
function wire(g: BufferGeometry): BufferGeometry {
    const w = new EdgesGeometry(g, 1);
    g.dispose();
    return w;
}

/** A hull or mesh collider's outline: the edges of the entity's meshes, in its frame. */
function meshOutline(entity: ThreeEntity, runtime: Runtime): BufferGeometry | null {
    const geometry = colliderGeometry(entity, runtime);
    if (!geometry) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(geometry.vertices, 3));
    g.setIndex([...geometry.indices]);
    const edges = new EdgesGeometry(g, 20);
    g.dispose();
    return edges;
}
