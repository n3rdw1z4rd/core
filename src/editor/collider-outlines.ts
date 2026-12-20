import {
    BoxGeometry, BufferGeometry, CapsuleGeometry, ConeGeometry, CylinderGeometry, EdgesGeometry, Float32BufferAttribute, LineBasicMaterial,
    LineSegments, Scene, SphereGeometry,
} from 'three';
import { colliderFrame, colliderGeometry, colliderSize, physicsOf, type ColliderComponent, type PhysicsDimension } from '../engine/physics';
import type { Runtime } from '../engine/runtime';
import type { ThreeEntity } from '../three/ecs';

/**
 * The editor's outlines of colliders: a wireframe of each `Collider`'s shape, where physics will
 * put it, drawn over the scene while editing. Shapes are rebuilt only when their size changes. In
 * a project with 2D physics they're the flat outlines physics uses, on the X–Y plane.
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
        const dimension = physicsOf(this.runtime)?.dimension ?? '3d';
        for (const entity of this.runtime.world.query('Collider')) {
            const c = entity.userData.components.Collider as unknown as ColliderComponent;
            const { position, quaternion, scale } = colliderFrame(entity, c, dimension);
            const dims = colliderSize(c, scale, dimension);
            const mesh = c.shape === 'hull' || c.shape === 'mesh';
            // (a mesh shape's key changes with the entity's meshes: their count is cheap to watch;
            // in 2D, its tilt changes its outline too)
            const tilt = dimension === '2d' && mesh ? entity.getWorldQuaternion(quaternion.clone()).toArray().map((n) => n.toFixed(3)).join() : '';
            const key = mesh ? `${dimension}:${c.shape}:${scale.toArray().map((n) => n.toFixed(4))}:${meshCount(entity)}:${tilt}` : dims ? `${dimension}:${c.shape}:${dims.size.toArray().map((n) => n.toFixed(4))}:${dims.radius.toFixed(4)}` : '';
            let entry = this.lines.get(entity);
            if (entry && entry.key !== key) {
                entry.line.geometry.dispose();
                entry.line.removeFromParent();
                this.lines.delete(entity);
                entry = undefined;
            }
            if (!key) continue;
            if (!entry) {
                const geometry = mesh ? meshOutline(entity, this.runtime, dimension, c.shape) : dimension === '2d' ? flatOutline(c.shape, dims!) : primitiveOutline(c.shape, dims!);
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

/** A 2D shape's outline, flat on the X–Y plane: a loop of points. */
function flatOutline(shape: ColliderComponent['shape'], dims: NonNullable<ReturnType<typeof colliderSize>>): BufferGeometry {
    const { size, radius: r, length } = dims;
    const points: [number, number][] = [];
    const arc = (cx: number, cy: number, from: number, to: number, n: number) => {
        for (let i = 0; i <= n; i++) {
            const a = from + ((to - from) * i) / n;
            points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
        }
    };
    switch (shape) {
        case 'sphere':
            arc(0, 0, 0, 2 * Math.PI, 32);
            break;
        case 'capsule': {
            const half = Math.max(0, length / 2 - r);
            arc(0, half, 0, Math.PI, 12);
            arc(0, -half, Math.PI, 2 * Math.PI, 12);
            break;
        }
        case 'cone':
            points.push([-r, -length / 2], [r, -length / 2], [0, length / 2]);
            break;
        case 'cylinder':
            points.push([-r, -length / 2], [r, -length / 2], [r, length / 2], [-r, length / 2]);
            break;
        default:
            points.push([-size.x / 2, -size.y / 2], [size.x / 2, -size.y / 2], [size.x / 2, size.y / 2], [-size.x / 2, size.y / 2]);
    }
    return loop(points);
}

/** Line segments around a closed loop of points on the X–Y plane. */
function loop(points: [number, number][]): BufferGeometry {
    const out: number[] = [];
    for (let i = 0; i < points.length; i++) {
        const [x0, y0] = points[i];
        const [x1, y1] = points[(i + 1) % points.length];
        out.push(x0, y0, 0, x1, y1, 0);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(out, 3));
    return g;
}

/** The convex hull of points on a plane (Andrew's monotone chain), anticlockwise. */
function hull2d(points: [number, number][]): [number, number][] {
    const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower: [number, number][] = [];
    for (const q of p) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
        lower.push(q);
    }
    const upper: [number, number][] = [];
    for (const q of p.reverse()) {
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
        upper.push(q);
    }
    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * A hull or mesh collider's outline: the edges of the entity's meshes, in its frame. In 2D, a
 * hull's is its convex outline, and a mesh's the outer edges of its flattened triangles.
 */
function meshOutline(entity: ThreeEntity, runtime: Runtime, dimension: PhysicsDimension, shape: ColliderComponent['shape']): BufferGeometry | null {
    const geometry = colliderGeometry(entity, runtime, dimension);
    if (!geometry) return null;
    if (dimension === '2d' && shape === 'hull') {
        const pts: [number, number][] = [];
        for (let i = 0; i < geometry.vertices.length; i += 3) pts.push([geometry.vertices[i], geometry.vertices[i + 1]]);
        return loop(hull2d(pts));
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(geometry.vertices, 3));
    g.setIndex([...geometry.indices]);
    const edges = new EdgesGeometry(g, 20);
    g.dispose();
    return edges;
}
