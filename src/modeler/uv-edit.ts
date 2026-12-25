// Editing UVs in the UV view, Blender's way: the faces selected in the 3D view are the ones to
// edit; their corners are selected apart from the mesh (a click, Shift+click, a box), and moved,
// turned and scaled with G, R and S, as one undo step each. P pins corners, so Unwrap keeps them.
import type { EditMode } from './edit-mode';
import type { EditMesh } from './mesh';
import { uvIslands } from './uv';
import type { UVView } from './uv-view';

/** What the UV editor works through. @category Modeler */
export interface UVEditorHost {
    editMode: EditMode;
    say(text: string): void;
}

/** What G, R and S do to UVs. @category Modeler */
export type UVTool = 'move' | 'rotate' | 'scale';

const PICK_PX = 8;
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/**
 * Selects and transforms UVs in a {@link UVView}. Keys go to it while the pointer is over the
 * view ({@link handleKey}): G, R and S (X or Y keeps to an axis, a typed number gives the amount,
 * Ctrl snaps), A, Alt+A, Ctrl+I, L (the island under the pointer), Ctrl+L (the islands of the
 * selection), P and Alt+P (pin and unpin), Home (frame).
 *
 * @category Modeler
 */
export class UVEditor {
    /** a transform is running: the modeler's other keys wait */
    busy = false;

    constructor(readonly view: UVView, private readonly host: UVEditorHost) {
        view.onLeft = (e, x, y) => this.press(e, x, y);
    }

    private get edit(): EditMesh | null {
        return this.view.shown ? this.host.editMode.edit : null;
    }

    private offset(edit: EditMesh): number | undefined {
        return edit.loopLayout.find((l) => l.name === 'uv' && l.itemSize === 2)?.offset;
    }

    /** the corners to edit: those of the faces selected in the 3D view */
    loops(edit: EditMesh): number[] {
        return [...edit.selectedFaces].flatMap((f) => edit.faceLoops[f]);
    }

    /** Corners that are one UV point: the same vertex at the same place. */
    private sameKey(edit: EditMesh, o: number, l: number): string {
        const d = edit.loopData[l];
        return `${edit.loopVert[l]}|${d[o]},${d[o + 1]}`;
    }

    /** the corners with each one's point: picking a corner picks the point */
    private points(edit: EditMesh, o: number): Map<string, number[]> {
        const out = new Map<string, number[]>();
        for (const l of this.loops(edit)) {
            const k = this.sameKey(edit, o, l);
            const list = out.get(k);
            if (list) list.push(l); else out.set(k, [l]);
        }
        return out;
    }

    /** The corners under a place on the canvas: the nearest point, or else the face it's in. */
    pick(x: number, y: number): number[] {
        const edit = this.edit;
        const o = edit ? this.offset(edit) : undefined;
        if (!edit || o === undefined) return [];
        let best: number[] = [];
        let near = PICK_PX * PICK_PX;
        for (const loops of this.points(edit, o).values()) {
            const d = edit.loopData[loops[0]];
            const [px, py] = this.view.toScreen(d[o], d[o + 1]);
            const dd = (px - x) ** 2 + (py - y) ** 2;
            if (dd < near) { near = dd; best = loops; }
        }
        if (best.length) return best;
        for (const f of edit.selectedFaces) {
            const pts = edit.faceLoops[f].map((l) => this.view.toScreen(edit.loopData[l][o], edit.loopData[l][o + 1]));
            let inside = false;
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
                const [xi, yi] = pts[i], [xj, yj] = pts[j];
                if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
            }
            if (inside) return this.stick(edit, o, edit.faceLoops[f]);
        }
        return [];
    }

    /** the corners and every other corner at the same points */
    private stick(edit: EditMesh, o: number, loops: number[]): number[] {
        const keys = new Set(loops.map((l) => this.sameKey(edit, o, l)));
        return this.loops(edit).filter((l) => keys.has(this.sameKey(edit, o, l)));
    }

    /** Changes the UV selection, one undo step. */
    select(label: string, fn: (selected: Set<number>, edit: EditMesh) => void): void {
        this.host.editMode.change(label, (e) => fn(e.uvSelected, e));
    }

    selectAll(): void { const e = this.edit; if (e) this.select('Select all UVs', (s) => { for (const l of this.loops(e)) s.add(l); }); }
    selectNone(): void { this.select('Select no UVs', (s) => s.clear()); }
    invert(): void {
        const e = this.edit;
        if (e) this.select('Invert UV selection', (s) => { for (const l of this.loops(e)) { if (s.has(l)) s.delete(l); else s.add(l); } });
    }

    /** Selects whole islands: those under the pointer (`under`), or those with something selected. */
    selectLinked(under?: { x: number; y: number }): void {
        const edit = this.edit;
        if (!edit || this.offset(edit) === undefined) return;
        const seed = new Set(under ? this.pick(under.x, under.y) : [...edit.uvSelected]);
        if (!seed.size) return this.host.say(under ? 'Point at an island to select it (L)' : 'Select some UVs first');
        this.select('Select linked UVs', (s) => {
            for (const island of uvIslands(edit, edit.selectedFaces)) {
                const loops = island.flatMap((f) => edit.faceLoops[f]);
                if (loops.some((l) => seed.has(l))) for (const l of loops) s.add(l);
            }
        });
    }

    /** Pins (or unpins) the selected corners: Unwrap keeps pinned corners where they are. */
    pin(on: boolean): void {
        const edit = this.edit;
        if (!edit) return;
        const chosen = this.loops(edit).filter((l) => edit.uvSelected.has(l));
        if (!chosen.length) return this.host.say(`${on ? 'Pin' : 'Unpin'}: select UVs first`);
        let n = 0;
        this.host.editMode.modify(on ? 'Pin UVs' : 'Unpin UVs', (e) => {
            for (const l of chosen) if (e.uvPinned.has(l) !== on) { if (on) e.uvPinned.add(l); else e.uvPinned.delete(l); n++; }
            return n > 0;
        });
        this.host.say(n ? `${on ? 'Pinned' : 'Unpinned'} ${plural(n, 'corner')}` : `Those UVs are ${on ? 'pinned' : 'not pinned'} already`);
        this.view.draw();
    }

    /* ── the pointer: a click selects, a drag draws a box ───────────────── */

    private press(e: PointerEvent, x: number, y: number): void {
        if (this.busy || !this.edit) return;
        const how = e.shiftKey ? 'add' : e.ctrlKey || e.metaKey ? 'subtract' : 'set';
        const canvas = this.view.canvas;
        try { canvas.setPointerCapture(e.pointerId); } catch { /* a pointer that is already gone */ }
        let dragged = false;
        const move = (m: PointerEvent) => {
            const at = this.view.local(m);
            if (!dragged && Math.hypot(at.x - x, at.y - y) < 4) return;
            dragged = true;
            this.view.box = { x0: x, y0: y, x1: at.x, y1: at.y };
            this.view.draw();
        };
        const up = (u: PointerEvent) => {
            canvas.removeEventListener('pointermove', move);
            canvas.removeEventListener('pointerup', up);
            canvas.removeEventListener('pointercancel', up);
            if (u.type === 'pointercancel') { this.view.box = null; this.view.draw(); return; }
            if (dragged) {
                const b = this.view.box!;
                this.view.box = null;
                this.boxSelect(b, how);
            } else this.click(x, y, e.shiftKey);
            this.view.draw();
        };
        canvas.addEventListener('pointermove', move);
        canvas.addEventListener('pointerup', up);
        canvas.addEventListener('pointercancel', up);
    }

    /** A click: picks the point (or face) under it alone, or with `toggle` adds or takes it away. */
    click(x: number, y: number, toggle = false): void {
        const loops = this.pick(x, y);
        if (!loops.length) { if (!toggle) this.selectNone(); return; }
        this.select('Select UVs', (s) => {
            const on = !toggle || !loops.every((l) => s.has(l));
            if (!toggle) s.clear();
            for (const l of loops) if (on) s.add(l); else s.delete(l);
        });
    }

    /** A box on the canvas: the points in it become the selection, or are added or taken away. */
    boxSelect(b: { x0: number; y0: number; x1: number; y1: number }, how: 'set' | 'add' | 'subtract'): void {
        const edit = this.edit;
        const o = edit ? this.offset(edit) : undefined;
        if (!edit || o === undefined) return;
        const [x0, x1, y0, y1] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1), Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)];
        const inside = this.loops(edit).filter((l) => {
            const [x, y] = this.view.toScreen(edit.loopData[l][o], edit.loopData[l][o + 1]);
            return x >= x0 && x <= x1 && y >= y0 && y <= y1;
        });
        this.select('Box select UVs', (s) => {
            if (how === 'set') s.clear();
            for (const l of inside) if (how === 'subtract') s.delete(l); else s.add(l);
        });
    }

    /* ── G, R and S ─────────────────────────────────────────────────────── */

    /**
     * Moves, turns or scales the selected UVs with the pointer, about the middle of their box, until
     * a click or Enter applies it (one undo step) or Escape or a right click cancels. Returns why it
     * can't start, or null.
     */
    transform(kind: UVTool): string | null {
        const edit = this.edit;
        const o = edit ? this.offset(edit) : undefined;
        if (!edit || o === undefined) return 'Unwrap the faces first (U)';
        const loops = this.loops(edit).filter((l) => edit.uvSelected.has(l));
        if (!loops.length) return 'Select UVs to transform (in the UV view)';
        const from = new Map(loops.map((l) => [l, [edit.loopData[l][o], edit.loopData[l][o + 1]] as [number, number]]));
        let [u0, v0, u1, v1] = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [u, v] of from.values()) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
        const pivot: [number, number] = [(u0 + u1) / 2, (v0 + v1) / 2];
        const view = this.view;
        const start = { ...view.pointer };
        const startUV = view.toUV(start.x, start.y);
        const input = { axis: null as 'x' | 'y' | null, typed: '', snap: false };
        const label = kind === 'move' ? 'Move UVs' : kind === 'rotate' ? 'Rotate UVs' : 'Scale UVs';
        const status = this.host.editMode.status;
        let at = { ...start };
        let result: (p: [number, number]) => [number, number] = (p) => p;

        const update = () => {
            const typed = input.typed && input.typed !== '-' && input.typed !== '.' ? Number(input.typed) : null;
            const now = view.toUV(at.x, at.y);
            let text = '';
            if (kind === 'move') {
                let [du, dv] = [now[0] - startUV[0], now[1] - startUV[1]];
                if (typed !== null) [du, dv] = input.axis === 'y' ? [0, typed] : [typed, 0];
                else if (input.snap) [du, dv] = [Math.round(du * 32) / 32, Math.round(dv * 32) / 32];
                if (input.axis === 'x') dv = 0;
                if (input.axis === 'y') du = 0;
                result = ([u, v]) => [u + du, v + dv];
                text = `Move UVs ${du.toFixed(4)}, ${dv.toFixed(4)}`;
            } else if (kind === 'rotate') {
                const a0 = Math.atan2(startUV[1] - pivot[1], startUV[0] - pivot[0]);
                const a1 = Math.atan2(now[1] - pivot[1], now[0] - pivot[0]);
                let deg = typed ?? ((a1 - a0) * 180) / Math.PI;
                if (typed === null && input.snap) deg = Math.round(deg / 5) * 5;
                deg = ((deg + 540) % 360) - 180;
                const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
                result = ([u, v]) => [pivot[0] + (u - pivot[0]) * c - (v - pivot[1]) * s, pivot[1] + (u - pivot[0]) * s + (v - pivot[1]) * c];
                text = `Rotate UVs ${deg.toFixed(1)}°`;
            } else {
                const [sx, sy] = view.toScreen(pivot[0], pivot[1]);
                const d0 = Math.hypot(start.x - sx, start.y - sy) || 1;
                let k = typed ?? Math.hypot(at.x - sx, at.y - sy) / d0;
                if (typed === null && input.snap) k = Math.round(k * 10) / 10;
                const [kx, ky] = input.axis === 'x' ? [k, 1] : input.axis === 'y' ? [1, k] : [k, k];
                result = ([u, v]) => [pivot[0] + (u - pivot[0]) * kx, pivot[1] + (v - pivot[1]) * ky];
                text = `Scale UVs ${k.toFixed(3)}`;
            }
            for (const [l, p] of from) [edit.loopData[l][o], edit.loopData[l][o + 1]] = result(p);
            this.host.editMode.preview();
            view.draw();
            status.set(`${text}${input.axis ? ` along ${input.axis.toUpperCase()}` : ''}${input.typed ? ` (typed ${input.typed})` : ''} · click or Enter applies, Esc cancels`);
        };
        const put = (to: (p: [number, number]) => [number, number]) => { for (const [l, p] of from) [edit.loopData[l][o], edit.loopData[l][o + 1]] = to(p); };
        const end = (apply: boolean) => {
            removeEventListener('pointermove', onMove, true);
            removeEventListener('pointerdown', onDown, true);
            removeEventListener('keydown', onKey, true);
            removeEventListener('keyup', onKeyUp, true);
            this.busy = false;
            status.set('');
            const final = result;
            put((p) => p);
            if (apply && [...from].some(([, p]) => { const q = final(p); return q[0] !== p[0] || q[1] !== p[1]; })) {
                this.host.editMode.modify(label, () => { put(final); return true; });
            } else this.host.editMode.preview();
            view.draw();
        };
        const onMove = (e: PointerEvent) => { at = view.local(e); input.snap = e.ctrlKey || e.metaKey; update(); };
        const onDown = (e: PointerEvent) => {
            e.preventDefault();
            e.stopImmediatePropagation();
            end(e.button === 0);
        };
        const onKey = (e: KeyboardEvent) => {
            e.preventDefault();
            e.stopImmediatePropagation();
            const k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
            if (e.key === 'Enter') return end(true);
            if (e.key === 'Escape') return end(false);
            if (k === 'x' || k === 'y') input.axis = input.axis === k ? null : k;
            else if (/^[0-9.]$/.test(e.key)) input.typed += e.key;
            else if (e.key === '-') input.typed = input.typed.startsWith('-') ? input.typed.slice(1) : `-${input.typed}`;
            else if (e.key === 'Backspace') input.typed = input.typed.slice(0, -1);
            else if (e.key === 'Control' || e.key === 'Meta') input.snap = true;
            else return;
            update();
        };
        const onKeyUp = (e: KeyboardEvent) => { if (e.key === 'Control' || e.key === 'Meta') { input.snap = false; update(); } };
        this.busy = true;
        addEventListener('pointermove', onMove, true);
        addEventListener('pointerdown', onDown, true);
        addEventListener('keydown', onKey, true);
        addEventListener('keyup', onKeyUp, true);
        update();
        return null;
    }

    /**
     * A key while the pointer is over the UV view: handles it and returns true if it's one of the
     * view's (the others go on to the modeler: Tab, U, undo…).
     */
    handleKey(e: KeyboardEvent): boolean {
        if (this.busy || !this.view.hovered || !this.view.shown) return false;
        const k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
        const mod = e.ctrlKey || e.metaKey;
        const run = (fn: () => unknown) => {
            e.preventDefault();
            const why = fn();
            if (typeof why === 'string') this.host.say(why);
            return true;
        };
        if (e.key === 'Home') return run(() => this.view.frame());
        if (!this.edit) return false;
        if (!mod && !e.altKey && !e.shiftKey && (k === 'g' || k === 'r' || k === 's')) return run(() => this.transform(k === 'g' ? 'move' : k === 'r' ? 'rotate' : 'scale'));
        if (!mod && k === 'a') return run(() => (e.altKey ? this.selectNone() : this.selectAll()));
        if (mod && k === 'i') return run(() => this.invert());
        if (k === 'l' && !e.altKey) return run(() => this.selectLinked(mod ? undefined : this.view.pointer));
        if (!mod && k === 'p') return run(() => this.pin(!e.altKey));
        return false;
    }
}
