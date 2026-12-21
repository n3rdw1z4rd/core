import { Matrix4, Plane, Quaternion, Ray, Raycaster, Vector2, Vector3, type Camera } from 'three';

/** What G, R and S do: move, rotate or scale. @category Modeler */
export type TransformKind = 'move' | 'rotate' | 'scale';

/** A world axis, as X, Y and Z constrain a transform. @category Modeler */
export type Axis = 'x' | 'y' | 'z';

const AXES: Record<Axis, Vector3> = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), z: new Vector3(0, 0, 1) };

/** How a transform is constrained and what was typed: see {@link PointTransform}. @category Modeler */
export interface TransformInput {
    /** along (or, with `plane`, across) one world axis or the normal given, or free */
    axis: Axis | 'normal' | null;
    /** with `axis`: in the plane across it (Shift+X), not along it */
    plane: boolean;
    /** a number typed, as Blender takes one: metres, degrees or a factor; '' when none */
    typed: string;
    /** in steps: 0.1 m, 5°, 0.1 (Ctrl held) */
    snap: boolean;
}

/** A screen point, CSS px on the canvas, and the view it's in. */
export interface ScreenPoint {
    x: number;
    y: number;
}

/**
 * Moves, rotates or scales a set of points about their middle, from where the pointer is, as
 * Blender's G, R and S: the transform follows the pointer from where it started, constrained to
 * an axis or a plane, or set by a typed number.
 *
 * The points are in a local space (an object's), `matrix` takes them to the world, where the
 * axes are.
 *
 * @category Modeler
 */
export class PointTransform {
    /** the middle of the points, in the world */
    readonly pivot = new Vector3();
    private readonly start: ScreenPoint;
    private readonly inverse: Matrix4;
    private readonly world: Vector3[];
    /** the last transform worked out: how far, how much, which way (for the status line) */
    value = 0;
    readonly delta = new Vector3();

    constructor(
        readonly kind: TransformKind,
        /** the points, in local space: their positions at the start */
        readonly original: readonly [number, number, number][],
        readonly matrix: Matrix4,
        private readonly camera: Camera,
        private readonly width: number,
        private readonly height: number,
        start: ScreenPoint,
        /** the direction N constrains to (world): a face's normal, for extrude */
        private readonly normal?: Vector3,
    ) {
        this.inverse = matrix.clone().invert();
        this.world = original.map((p) => new Vector3(...p).applyMatrix4(matrix));
        for (const p of this.world) this.pivot.add(p);
        if (this.world.length) this.pivot.divideScalar(this.world.length);
        // rotating and scaling measure from the middle: start clear of it
        const c = this.screen(this.pivot);
        this.start = kind !== 'move' && Math.hypot(start.x - c.x, start.y - c.y) < 8 ? { x: c.x + 60, y: c.y } : start;
    }

    /** The points' new local positions, for the pointer at `at`. */
    apply(at: ScreenPoint, input: TransformInput): [number, number, number][] {
        const map = this.worldMap(at, input);
        const out = new Vector3();
        return this.world.map((p) => out.copy(p).applyMatrix4(map).applyMatrix4(this.inverse).toArray() as [number, number, number]);
    }

    /** The transform, for the pointer at `at`, as a matrix in the world (about the pivot). */
    worldMap(at: ScreenPoint, input: TransformInput): Matrix4 {
        const typed = input.typed === '' || input.typed === '-' ? null : Number(input.typed);
        const map = this.kind === 'move' ? this.move(at, input, typed) : this.kind === 'rotate' ? this.rotate(at, input, typed) : this.scale(at, input, typed);
        const { x, y, z } = this.pivot;
        return new Matrix4().makeTranslation(x, y, z).multiply(map).multiply(new Matrix4().makeTranslation(-x, -y, -z));
    }

    /** What the transform is now, for the status line: "Move X 0.25 m". */
    describe(input: TransformInput): string {
        const what = this.kind === 'move' ? 'Move' : this.kind === 'rotate' ? 'Rotate' : 'Scale';
        const name = input.axis === 'normal' ? 'the normal' : input.axis?.toUpperCase();
        const along = input.axis ? ` ${input.plane ? `across ${name}` : input.axis === 'normal' ? 'along the normal' : name}` : '';
        const fmt = (x: number) => String(+x.toFixed(4));
        const amount = input.typed !== '' ? `${input.typed}${this.kind === 'rotate' ? '°' : ''}`
            : this.kind === 'move' ? (input.axis && !input.plane ? `${fmt(this.value)} m` : `${fmt(this.delta.x)}, ${fmt(this.delta.y)}, ${fmt(this.delta.z)} m`)
            : this.kind === 'rotate' ? `${fmt(this.value)}°` : `× ${fmt(this.value)}`;
        return `${what}${along}: ${amount}  ·  X Y Z${this.normal ? ' N' : ''} constrain (Shift+: across), type a number, click or Enter to apply, Esc or right-click to cancel`;
    }

    /* ── the three kinds ───────────────────────────────────────── */

    private move(at: ScreenPoint, input: TransformInput, typed: number | null): Matrix4 {
        const d = this.delta.set(0, 0, 0);
        const axis = this.axisOf(input);
        if (typed !== null) {
            // a number: so far along the axis (along X when free)
            d.copy(axis && !input.plane ? axis : AXES.x).multiplyScalar(typed);
            this.value = typed;
        } else if (axis && !input.plane) {
            const t = this.alongLine(at, axis) - this.alongLine(this.start, axis);
            this.value = input.snap ? Math.round(t * 10) / 10 : t;
            d.copy(axis).multiplyScalar(this.value);
        } else {
            // free: in the plane facing the view; across an axis: in the plane across it
            const normal = axis ? axis.clone() : this.viewDirection();
            const plane = new Plane().setFromNormalAndCoplanarPoint(normal, this.pivot);
            const a = this.ray(this.start).intersectPlane(plane, new Vector3());
            const b = this.ray(at).intersectPlane(plane, new Vector3());
            if (a && b) d.subVectors(b, a);
            if (input.snap) d.set(Math.round(d.x * 10) / 10, Math.round(d.y * 10) / 10, Math.round(d.z * 10) / 10);
            this.value = d.length();
        }
        return new Matrix4().makeTranslation(d.x, d.y, d.z);
    }

    private rotate(at: ScreenPoint, input: TransformInput, typed: number | null): Matrix4 {
        // about the axis, or the line of sight
        const toViewer = this.viewDirection().negate();
        const axis = this.axisOf(input)?.clone() ?? toViewer.clone();
        let degrees: number;
        if (typed !== null) degrees = typed;
        else {
            const c = this.screen(this.pivot);
            const a = Math.atan2(this.start.y - c.y, this.start.x - c.x);
            const b = Math.atan2(at.y - c.y, at.x - c.x);
            let turn = ((b - a) * 180) / Math.PI;
            turn = ((turn + 540) % 360) - 180;
            // the screen's y runs down, so a turn on it is clockwise as seen: against the axis when it faces the viewer
            degrees = axis.dot(toViewer) >= 0 ? -turn : turn;
            if (input.snap) degrees = Math.round(degrees / 5) * 5;
        }
        this.value = degrees;
        return new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromAxisAngle(axis, (degrees * Math.PI) / 180));
    }

    private scale(at: ScreenPoint, input: TransformInput, typed: number | null): Matrix4 {
        let f: number;
        if (typed !== null) f = typed;
        else {
            const c = this.screen(this.pivot);
            f = Math.hypot(at.x - c.x, at.y - c.y) / Math.max(1, Math.hypot(this.start.x - c.x, this.start.y - c.y));
            if (input.snap) f = Math.round(f * 10) / 10;
        }
        this.value = f;
        const axis = this.axisOf(input);
        if (!axis) return new Matrix4().makeScale(f, f, f);
        // along the axis: I + (f - 1)·a·aᵀ; across it: f·I + (1 - f)·a·aᵀ
        const [k, base] = input.plane ? [1 - f, f] : [f - 1, 1];
        const { x, y, z } = axis;
        return new Matrix4().set(
            base + k * x * x, k * x * y, k * x * z, 0,
            k * y * x, base + k * y * y, k * y * z, 0,
            k * z * x, k * z * y, base + k * z * z, 0,
            0, 0, 0, 1,
        );
    }

    /** the constraint's direction, if any (the normal falls back to free when there's none) */
    private axisOf(input: TransformInput): Vector3 | null {
        if (input.axis === 'normal') return this.normal?.clone().normalize() ?? null;
        return input.axis ? AXES[input.axis] : null;
    }

    /* ── the view ──────────────────────────────────────────────── */

    private screen(p: Vector3): ScreenPoint {
        const v = p.clone().project(this.camera);
        return { x: (v.x + 1) / 2 * this.width, y: (1 - v.y) / 2 * this.height };
    }

    private ray(at: ScreenPoint): Ray {
        const r = new Raycaster();
        r.setFromCamera(new Vector2((at.x / this.width) * 2 - 1, -(at.y / this.height) * 2 + 1), this.camera);
        return r.ray;
    }

    /** which way the camera looks */
    private viewDirection(): Vector3 {
        return this.camera.getWorldDirection(new Vector3());
    }

    /** how far along the line through the pivot is nearest the ray through a screen point */
    private alongLine(at: ScreenPoint, axis: Vector3): number {
        const ray = this.ray(at);
        // the closest points of two lines: the axis (pivot + t·axis) and the ray
        const w = this.pivot.clone().sub(ray.origin);
        const b = axis.dot(ray.direction);
        const d = axis.dot(w);
        const e = ray.direction.dot(w);
        const denom = 1 - b * b;
        if (Math.abs(denom) < 1e-6) return 0;
        return (b * e - d) / denom;
    }
}
