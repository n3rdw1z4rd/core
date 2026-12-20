/**
 * Docks as free windows over the app's view, as plain data and functions (no DOM).
 *
 * Each window has a size and, on each axis, either a free position or a snap: one of its edges
 * held to an edge of the host (the screen) or of another window. A snapped window follows what
 * it's snapped to (it moves, it resizes, it rolls up), and windows held only by one move along
 * with it. No window is taller than its content.
 */

export type Side = 'left' | 'right' | 'top' | 'bottom';

/** the host (the screen), as a snap target */
export const HOST = 'host';

/** one of a window's edges held to an edge of the host or of another window, on the same axis */
export interface Snap {
    /** HOST, or the window's id */
    to: string,
    mine: Side,
    theirs: Side,
}

/** a window's place (what's saved) */
export interface DockState {
    id: string,
    /** where it is when it's free on that axis (kept up to date as it moves) */
    x: number,
    y: number,
    width: number,
    /** the most it's allowed (it's never taller than its content either) */
    height: number,
    /** rolled up to its title bar */
    collapsed: boolean,
    snapX?: Snap,
    snapY?: Snap,
}

export interface Rect { x: number, y: number, width: number, height: number }

/** how tall each window's content wants it (with its title), px; undefined: no limit */
export type NaturalHeight = (id: string) => number | undefined;

/** title bar height, px */
export const TITLE_HEIGHT = 26;
export const MIN_WIDTH = 120;
/** the least a window's height goes down to by dragging (its title and a little) */
export const MIN_HEIGHT = TITLE_HEIGHT + 40;
/** how near (px) an edge comes to another before it snaps */
export const SNAP_DISTANCE = 10;

const axisOf = (side: Side): 'x' | 'y' => (side === 'left' || side === 'right' ? 'x' : 'y');
const low = (r: Rect, axis: 'x' | 'y') => (axis === 'x' ? r.x : r.y);
const span = (r: Rect, axis: 'x' | 'y') => (axis === 'x' ? r.width : r.height);
/** where a rect's side is */
export function edgeOf(r: Rect, side: Side): number {
    switch (side) {
        case 'left': return r.x;
        case 'right': return r.x + r.width;
        case 'top': return r.y;
        case 'bottom': return r.y + r.height;
    }
}

/**
 * Where every window is shown: snapped ones where their snaps put them, free ones where they
 * were left, all kept inside the host; none taller than its content (rolled up: its title).
 * Windows stacked one below another that would run past the host's bottom share the room: the
 * tallest give way first, down to MIN_HEIGHT (and scroll), so each one's title stays in view.
 */
export function resolve(docks: DockState[], host: Rect, natural: NaturalHeight = () => undefined): Map<string, Rect> {
    const first = place(docks, host, natural, new Map());
    const caps = stackCaps(docks, host, first, natural);
    return caps.size ? place(docks, host, natural, caps) : first;
}

/** how tall `d` is when there's room: its content, at most its own height (rolled up: its title) */
const wanted = (d: DockState, natural: NaturalHeight): number =>
    d.collapsed ? TITLE_HEIGHT : Math.max(TITLE_HEIGHT, Math.min(d.height, natural(d.id) ?? Infinity));

/** is `d` stacked right under another window (its top on that one's bottom)? which one */
const under = (d: DockState): string | undefined =>
    d.snapY && d.snapY.to !== HOST && d.snapY.mine === 'top' && d.snapY.theirs === 'bottom' ? d.snapY.to : undefined;

/**
 * The heights the windows in stacks that run past the host's bottom are held to: for each stack
 * (a window and those under it, top to bottom), one level that the taller windows are cut to
 * (never below MIN_HEIGHT, nor a window under its own), so that the stack fits.
 */
function stackCaps(docks: DockState[], host: Rect, rects: Map<string, Rect>, natural: NaturalHeight): Map<string, number> {
    const byId = new Map(docks.map((d) => [d.id, d]));
    const below = new Map<string, DockState[]>();
    for (const d of docks) {
        const above = under(d);
        if (above && rects.has(above)) below.set(above, [...(below.get(above) ?? []), d]);
    }
    // every stack, from a window not under another down each way it branches
    const stacks: string[][] = [];
    const walk = (id: string, path: string[]) => {
        const next = below.get(id) ?? [];
        if (!next.length) { stacks.push(path); return; }
        for (const d of next) if (!path.includes(d.id)) walk(d.id, [...path, d.id]);
    };
    for (const d of docks) {
        const above = under(d);
        if ((!above || !rects.has(above)) && below.has(d.id)) walk(d.id, [d.id]);
    }

    const caps = new Map<string, number>();
    const bottom = host.y + host.height;
    for (const stack of stacks) {
        const heights = stack.map((id) => Math.min(wanted(byId.get(id)!, natural), host.height));
        const room = bottom - rects.get(stack[0])!.y;
        const total = heights.reduce((a, b) => a + b, 0);
        if (total <= room) continue;
        // the level L where Σ min(h, max(L, floor)) = room, floor = min(h, MIN_HEIGHT); with no
        // room for even the floors, each is held at its floor
        const floors = heights.map((h) => Math.min(h, MIN_HEIGHT));
        if (floors.reduce((a, b) => a + b, 0) >= room) {
            stack.forEach((id, i) => caps.set(id, Math.min(caps.get(id) ?? Infinity, floors[i])));
            continue;
        }
        // (L ≥ MIN_HEIGHT here, so that's Σ min(h, L) = room: fill from the shortest up)
        const sorted = [...heights].sort((a, b) => a - b);
        let left = room, level = MIN_HEIGHT;
        for (let i = 0; i < sorted.length; i++) {
            const even = left / (sorted.length - i);
            if (sorted[i] >= even) { level = Math.max(MIN_HEIGHT, Math.floor(even)); break; }
            left -= sorted[i];
        }
        stack.forEach((id, i) => {
            if (heights[i] > level) caps.set(id, Math.min(caps.get(id) ?? Infinity, level));
        });
    }
    return caps;
}

function place(docks: DockState[], host: Rect, natural: NaturalHeight, caps: Map<string, number>): Map<string, Rect> {
    const byId = new Map(docks.map((d) => [d.id, d]));
    const out = new Map<string, Rect>();
    const visiting = new Set<string>();

    const rectOf = (d: DockState): Rect => {
        const done = out.get(d.id);
        if (done) return done;
        visiting.add(d.id);

        const width = Math.min(Math.max(MIN_WIDTH, d.width), host.width);
        let height = Math.min(wanted(d, natural), host.height, caps.get(d.id) ?? Infinity);

        const place = (snap: Snap | undefined, free: number, size: number): number => {
            if (!snap) return free;
            const target = snap.to === HOST ? host : byId.get(snap.to);
            // (a snap to a window that's gone, or round in a loop: free)
            if (!target || (snap.to !== HOST && visiting.has(snap.to))) return free;
            const r = snap.to === HOST ? host : rectOf(target as DockState);
            const at = edgeOf(r, snap.theirs);
            return snap.mine === 'left' || snap.mine === 'top' ? at : at - size;
        };
        let x = place(d.snapX, d.x, width);
        let y = place(d.snapY, d.y, height);

        // inside the host
        x = Math.max(host.x, Math.min(x, host.x + host.width - width));
        y = Math.max(host.y, Math.min(y, host.y + host.height - TITLE_HEIGHT));
        height = Math.min(height, host.y + host.height - y);

        const r = { x, y, width, height };
        visiting.delete(d.id);
        out.set(d.id, r);
        return r;
    };

    for (const d of docks) rectOf(d);
    return out;
}

/**
 * The windows that move along with `id`: it, and those snapped only to it (or to others moving
 * along), on every axis they're snapped on. One also held by the host or by a window that stays
 * put stays put.
 */
export function groupOf(docks: DockState[], id: string): Set<string> {
    const group = new Set([id]);
    for (let grew = true; grew;) {
        grew = false;
        for (const d of docks) {
            if (group.has(d.id)) continue;
            const snaps = [d.snapX, d.snapY].filter((s): s is Snap => !!s);
            if (snaps.length && snaps.every((s) => s.to !== HOST && group.has(s.to))) { group.add(d.id); grew = true; }
        }
    }
    return group;
}

/** a snap found while dragging: the snap, and the line to show for it */
export interface Found { snap: Snap, at: number, distance: number }

/**
 * The nearest snap for the edges `sides` of `rect` on one axis, against the host's edges and
 * those of the windows in `others` that are near enough the other way; null if none within
 * SNAP_DISTANCE. (The host wins a tie.)
 */
export function findSnap(rect: Rect, sides: Side[], host: Rect, others: [string, Rect][]): Found | null {
    const axis = axisOf(sides[0]);
    const across = axis === 'x' ? 'y' : 'x';
    const pairs: [Side, Side][] = axis === 'x'
        ? [['left', 'left'], ['left', 'right'], ['right', 'right'], ['right', 'left']]
        : [['top', 'top'], ['top', 'bottom'], ['bottom', 'bottom'], ['bottom', 'top']];

    let best: Found | null = null;
    const consider = (to: string, r: Rect, mine: Side, theirs: Side) => {
        const distance = Math.abs(edgeOf(rect, mine) - edgeOf(r, theirs));
        if (distance > SNAP_DISTANCE || (best && distance >= best.distance)) return;
        best = { snap: { to, mine, theirs }, at: edgeOf(r, theirs), distance };
    };

    for (const mine of sides) consider(HOST, host, mine, mine);
    for (const [id, r] of others) {
        // (only windows beside it, or nearly: lined up the other way)
        const gap = Math.max(low(r, across), low(rect, across)) - Math.min(low(r, across) + span(r, across), low(rect, across) + span(rect, across));
        if (gap > SNAP_DISTANCE) continue;
        for (const [mine, theirs] of pairs) if (sides.includes(mine)) consider(id, r, mine, theirs);
    }
    return best;
}

/** what a move or resize leaves: the new states, and the snapped lines to show while dragging */
export interface Dragged { docks: DockState[], guides: { axis: 'x' | 'y', at: number }[] }

/**
 * Moves window `id` by (dx, dy) from where it was (`rects`, as shown when the drag began), its
 * group with it, snapping its edges to the host's and other windows'. Windows snapped to the
 * group that stay put are let go of it (free where they are).
 */
export function moveWindow(docks: DockState[], rects: Map<string, Rect>, host: Rect, id: string, dx: number, dy: number): Dragged {
    const group = groupOf(docks, id);
    const start = rects.get(id);
    if (!start) return { docks, guides: [] };
    let x = start.x + dx, y = start.y + dy;
    const others = [...rects].filter(([o]) => !group.has(o));
    const guides: Dragged['guides'] = [];

    const sx = findSnap({ ...start, x, y }, ['left', 'right'], host, others);
    if (sx) { x = sx.snap.mine === 'left' ? sx.at : sx.at - start.width; guides.push({ axis: 'x', at: sx.at }); }
    const sy = findSnap({ ...start, x, y }, ['top', 'bottom'], host, others);
    if (sy) { y = sy.snap.mine === 'top' ? sy.at : sy.at - start.height; guides.push({ axis: 'y', at: sy.at }); }

    const out = docks.map((d) => {
        if (d.id === id) return { ...d, x, y, snapX: sx?.snap, snapY: sy?.snap };
        if (group.has(d.id)) return d;
        // let go of the group
        const r = rects.get(d.id)!;
        const keep = (s: Snap | undefined) => (s && s.to !== HOST && group.has(s.to) ? undefined : s);
        const snapX = keep(d.snapX), snapY = keep(d.snapY);
        return snapX === d.snapX && snapY === d.snapY ? d : { ...d, x: r.x, y: r.y, snapX, snapY };
    });
    return { docks: out, guides };
}

/** which edges a resize drags */
export interface Edges { left?: boolean, right?: boolean, top?: boolean, bottom?: boolean }

/**
 * Resizes window `id` by dragging `edges` by (dx, dy) from how it was (`rects`, as shown when the
 * drag began). A dragged edge snaps to nearby edges; an edge that was snapped lets go. A window
 * beside it, snapped to the dragged side edge, gives way (its far edge stays); ones under it
 * follow.
 */
export function resizeWindow(docks: DockState[], rects: Map<string, Rect>, host: Rect, id: string, edges: Edges, dx: number, dy: number): Dragged {
    const start = rects.get(id);
    const dock = docks.find((d) => d.id === id);
    if (!start || !dock) return { docks, guides: [] };
    const others = [...rects].filter(([o]) => o !== id);
    const guides: Dragged['guides'] = [];
    let { x, y, width, height } = start;
    let { snapX, snapY } = dock;

    const snapEdge = (side: Side, value: number): number => {
        const probe = { ...start };
        if (side === 'left' || side === 'right') { probe.x = side === 'left' ? value : value - start.width; }
        else { probe.y = side === 'top' ? value : value - start.height; }
        const f = findSnap(probe, [side], host, others);
        if (!f) return value;
        guides.push({ axis: axisOf(side), at: f.at });
        return f.at;
    };

    if (edges.right) {
        const right = snapEdge('right', start.x + start.width + dx);
        width = Math.max(MIN_WIDTH, right - start.x);
        if (snapX?.mine === 'right') snapX = undefined;
    } else if (edges.left) {
        const left = snapEdge('left', start.x + dx);
        width = Math.max(MIN_WIDTH, start.x + start.width - left);
        x = start.x + start.width - width;
        if (snapX?.mine === 'left') snapX = undefined;
    }
    if (!dock.collapsed) {
        if (edges.bottom) {
            const bottom = snapEdge('bottom', start.y + start.height + dy);
            height = Math.max(MIN_HEIGHT, bottom - start.y);
            if (snapY?.mine === 'bottom') snapY = undefined;
        } else if (edges.top) {
            const top = snapEdge('top', start.y + dy);
            height = Math.max(MIN_HEIGHT, start.y + start.height - top);
            y = start.y + start.height - height;
            if (snapY?.mine === 'top') snapY = undefined;
        }
    }

    const grew = { left: start.x - x, right: x + width - start.x - start.width };
    const out = docks.map((d) => {
        if (d.id === id) return { ...d, x, y, width, height: edges.top || edges.bottom ? height : d.height, snapX, snapY };
        // a window snapped to the side edge dragged gives way: its own far edge stays
        const s = d.snapX;
        if (s?.to === id && s.mine === 'left' && s.theirs === 'right' && edges.right) return { ...d, width: Math.max(MIN_WIDTH, rects.get(d.id)!.width - grew.right) };
        if (s?.to === id && s.mine === 'right' && s.theirs === 'left' && edges.left) return { ...d, width: Math.max(MIN_WIDTH, rects.get(d.id)!.width - grew.left) };
        return d;
    });
    return { docks: out, guides };
}

/** an app's first layout for a window: its size, and where it goes (a snap per axis, or a place) */
export interface DockSpec {
    id: string,
    width: number,
    /** the most it's allowed; default: as tall as its content */
    height?: number,
    collapsed?: boolean,
    x?: number,
    y?: number,
    /** its left edge on the host's left (HOST) or on another window's left */
    left?: string,
    right?: string,
    /** its left edge on another window's right */
    rightOf?: string,
    leftOf?: string,
    top?: string,
    bottom?: string,
    /** its top on another window's bottom */
    below?: string,
    above?: string,
}

/** a DockSpec as a DockState */
export function fromSpec(spec: DockSpec): DockState {
    const s = (to: string | undefined, mine: Side, theirs: Side): Snap | undefined => (to ? { to, mine, theirs } : undefined);
    return {
        id: spec.id, x: spec.x ?? 0, y: spec.y ?? 0,
        width: spec.width, height: spec.height ?? 100000, collapsed: spec.collapsed ?? false,
        snapX: s(spec.left, 'left', 'left') ?? s(spec.right, 'right', 'right') ?? s(spec.rightOf, 'left', 'right') ?? s(spec.leftOf, 'right', 'left'),
        snapY: s(spec.top, 'top', 'top') ?? s(spec.bottom, 'bottom', 'bottom') ?? s(spec.below, 'top', 'bottom') ?? s(spec.above, 'bottom', 'top'),
    };
}

/**
 * Checks a saved layout against the windows there are: every id once, numbers real, snaps to the
 * host or windows there are, on their own axis. Returns it, cleaned, or null if it won't do.
 */
export function validate(saved: unknown, ids: string[]): DockState[] | null {
    if (!Array.isArray(saved) || saved.length !== ids.length) return null;
    const seen = new Set<string>();
    const sides = { x: ['left', 'right'], y: ['top', 'bottom'] };
    const snap = (s: unknown, axis: 'x' | 'y', self: string): Snap | undefined | false => {
        if (s === undefined || s === null) return undefined;
        if (typeof s !== 'object') return false;
        const { to, mine, theirs } = s as Record<string, unknown>;
        if (typeof to !== 'string' || (to !== HOST && (!ids.includes(to) || to === self))) return false;
        if (!sides[axis].includes(mine as string) || !sides[axis].includes(theirs as string)) return false;
        return { to, mine: mine as Side, theirs: theirs as Side };
    };
    const out: DockState[] = [];
    for (const d of saved) {
        if (!d || typeof d !== 'object') return null;
        const { id, x, y, width, height, collapsed, snapX, snapY } = d as Record<string, unknown>;
        if (typeof id !== 'string' || !ids.includes(id) || seen.has(id)) return null;
        if (![x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
        const sx = snap(snapX, 'x', id), sy = snap(snapY, 'y', id);
        if (sx === false || sy === false) return null;
        seen.add(id);
        out.push({
            id, x: x as number, y: y as number, width: Math.max(MIN_WIDTH, width as number), height: Math.max(MIN_HEIGHT, height as number),
            collapsed: collapsed === true, ...(sx && { snapX: sx }), ...(sy && { snapY: sy }),
        });
    }
    return out;
}
