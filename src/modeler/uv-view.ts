// The UV view: the edited mesh's UVs over its texture, in a pane beside the 3D view. It draws,
// and pans and zooms; `uv-edit.ts` selects and moves the UVs in it.
import type { Texture } from 'three';
import type { EditMesh } from './mesh';

/** What the UV view shows. @category Modeler */
export interface UVViewSource {
    edit: EditMesh;
    /** what to call it: the mesh's name */
    name: string;
    /** the base colour texture to draw under the UVs */
    texture: Texture | null;
}

const images = new WeakMap<Texture, { version: number; image: CanvasImageSource | null }>();

/** A texture's image, as something a 2D canvas draws (a data texture, a TGA's, made into one). */
function drawable(texture: Texture): CanvasImageSource | null {
    const kept = images.get(texture);
    if (kept && kept.version === texture.version) return kept.image;
    const img = texture.image as { width?: number; height?: number; data?: ArrayLike<number> } | null;
    let image: CanvasImageSource | null = null;
    if (img && img.width && img.height) {
        if (img.data) {
            const { width, height, data } = img as { width: number; height: number; data: ArrayLike<number> };
            const channels = Math.round(data.length / (width * height));
            if (channels === 3 || channels === 4) {
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const pixels = new ImageData(width, height);
                for (let i = 0, j = 0; i < width * height; i++, j += channels) {
                    pixels.data[i * 4] = data[j];
                    pixels.data[i * 4 + 1] = data[j + 1];
                    pixels.data[i * 4 + 2] = data[j + 2];
                    pixels.data[i * 4 + 3] = channels === 4 ? data[j + 3] : 255;
                }
                canvas.getContext('2d')!.putImageData(pixels, 0, 0);
                image = canvas;
            }
        } else image = img as CanvasImageSource;
    }
    images.set(texture, { version: texture.version, image });
    return image;
}

/**
 * The UV view. Wheel zooms (about the pointer), a middle drag (or Alt and a drag) pans, Home (or
 * the Frame button) shows the whole square. All faces' UVs are drawn faintly; the faces selected
 * in the 3D view are the ones to edit, with their corners as points: selected ones orange,
 * pinned ones red.
 *
 * @category Modeler
 */
export class UVView {
    readonly element: HTMLElement;
    readonly canvas: HTMLCanvasElement;
    private readonly title: HTMLElement;
    private source: UVViewSource | null = null;
    /** the view: where the square's middle is (px from the canvas's middle), and its size in px per UV unit */
    private pan = [0, 0];
    private zoom = 0.9;
    private queued = false;
    private readonly resize: ResizeObserver;
    /** whether the pointer is over the view (keys then go to it, as in Blender) */
    hovered = false;
    /** where the pointer is, in CSS px on the canvas */
    pointer = { x: 0, y: 0 };
    /** a box being dragged, to draw (CSS px on the canvas) */
    box: { x0: number; y0: number; x1: number; y1: number } | null = null;
    /** a left button press (not with Alt), for selecting: given the point on the canvas */
    onLeft: ((e: PointerEvent, x: number, y: number) => void) | null = null;

    constructor(onClose: () => void) {
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'modeler-uv-canvas';
        this.canvas.tabIndex = 0;
        this.title = document.createElement('span');
        this.title.className = 'modeler-uv-title';
        const button = (label: string, title: string, fn: () => void) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'modeler-button';
            b.textContent = label;
            b.title = title;
            b.addEventListener('click', fn);
            return b;
        };
        const head = document.createElement('header');
        head.className = 'modeler-pane-title modeler-uv-head';
        const close = button('×', 'Close the UV view', onClose);
        close.setAttribute('aria-label', 'Close the UV view');
        head.append(this.title, button('Frame', 'Show the whole 0–1 square (Home)', () => this.frame()), close);
        this.element = document.createElement('section');
        this.element.className = 'modeler-uv';
        this.element.setAttribute('aria-label', 'UV view');
        this.element.append(head, this.canvas);
        this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
        this.canvas.addEventListener('pointerdown', this.onPointerDown);
        this.canvas.addEventListener('pointermove', (e) => { this.pointer = this.local(e); });
        this.canvas.addEventListener('pointerenter', (e) => { this.hovered = true; this.pointer = this.local(e); });
        this.canvas.addEventListener('pointerleave', () => { this.hovered = false; });
        this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
        this.canvas.addEventListener('keydown', (e) => { if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); this.frame(); } });
        this.resize = new ResizeObserver(() => this.draw());
        this.resize.observe(this.canvas);
    }

    /** Shows a mesh's UVs (null: none), and draws them. */
    show(source: UVViewSource | null): void {
        this.source = source;
        this.draw();
    }

    /** Shows the whole 0–1 square. */
    frame(): void {
        this.pan = [0, 0];
        this.zoom = 0.9;
        this.draw();
    }

    /** Draws again, at the next frame. */
    draw(): void {
        if (this.queued) return;
        this.queued = true;
        requestAnimationFrame(() => { this.queued = false; this.drawNow(); });
    }

    /** the square's size and corner, in canvas px; v goes up unless the texture says down */
    private view(): { size: number; x0: number; y0: number; up: boolean } {
        const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
        const size = Math.min(w, h) * this.zoom;
        const up = this.source?.texture ? this.source.texture.flipY : true;
        return { size, x0: w / 2 + this.pan[0] - size / 2, y0: h / 2 + this.pan[1] - size / 2, up };
    }

    /** Where a UV point is on the canvas (CSS px). */
    toScreen(u: number, v: number): [number, number] {
        const { size, x0, y0, up } = this.view();
        return [x0 + u * size, y0 + (up ? 1 - v : v) * size];
    }

    /** The UV point at a place on the canvas (CSS px). */
    toUV(x: number, y: number): [number, number] {
        const { size, x0, y0, up } = this.view();
        const v = (y - y0) / size;
        return [(x - x0) / size, up ? 1 - v : v];
    }

    /** a pointer event's place on the canvas, in CSS px */
    local(e: { clientX: number; clientY: number }): { x: number; y: number } {
        const r = this.canvas.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    /** What the view shows. */
    get shown(): UVViewSource | null {
        return this.source;
    }

    drawNow(): void {
        const { canvas } = this;
        const dpr = devicePixelRatio || 1;
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (!w || !h) return;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
        }
        const g = canvas.getContext('2d')!;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, w, h);
        const { size, x0, y0, up } = this.view();
        const texture = this.source?.texture ?? null;
        const image = texture ? drawable(texture) : null;
        this.title.textContent = !this.source ? 'UV · Tab into a mesh to see its UVs'
            : `UV · ${this.source.name || 'mesh'}${texture?.name ? ` · ${texture.name.replace(/^.*\//, '')}` : ''}`;

        // the square: the texture, or a dark square with a grid
        g.fillStyle = '#1b1c20';
        g.fillRect(x0, y0, size, size);
        if (image) {
            g.save();
            g.imageSmoothingEnabled = size < 1024;
            g.globalAlpha = 0.85;
            g.drawImage(image, x0, y0, size, size);
            g.restore();
        }
        g.strokeStyle = 'rgba(255,255,255,0.08)';
        g.lineWidth = 1;
        g.beginPath();
        for (let i = 1; i < 10; i++) {
            const t = Math.round(i * size / 10) + 0.5;
            g.moveTo(x0 + t, y0); g.lineTo(x0 + t, y0 + size);
            g.moveTo(x0, y0 + t); g.lineTo(x0 + size, y0 + t);
        }
        g.stroke();
        g.strokeStyle = 'rgba(255,255,255,0.35)';
        g.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(size), Math.round(size));

        const edit = this.source?.edit;
        const o = edit?.loopLayout.find((l) => l.name === 'uv' && l.itemSize === 2)?.offset;
        if (!edit || o === undefined) {
            if (edit) {
                g.fillStyle = 'rgba(255,255,255,0.6)';
                g.font = '12px system-ui, sans-serif';
                g.textAlign = 'center';
                g.fillText('No UVs: unwrap the faces (U)', x0 + size / 2, y0 + size / 2);
            }
            return;
        }
        const at = (l: number): [number, number] => {
            const d = edit.loopData[l];
            return [x0 + d[o] * size, y0 + (up ? 1 - d[o + 1] : d[o + 1]) * size];
        };
        const path = (f: number) => {
            const loops = edit.faceLoops[f];
            const [x, y] = at(loops[0]);
            g.moveTo(x, y);
            for (let i = 1; i < loops.length; i++) { const [px, py] = at(loops[i]); g.lineTo(px, py); }
            g.closePath();
        };
        // the faces not selected in the 3D view faintly
        g.strokeStyle = 'rgba(210,215,225,0.22)';
        g.beginPath();
        for (let f = 0; f < edit.faceCount; f++) if (!edit.selectedFaces.has(f)) path(f);
        g.stroke();
        if (edit.selectedFaces.size) {
            // the faces to edit: filled, orange where all their corners are selected
            const picked = edit.uvSelected;
            g.beginPath();
            for (const f of edit.selectedFaces) if (!edit.faceLoops[f].every((l) => picked.has(l))) path(f);
            g.fillStyle = 'rgba(255,255,255,0.07)';
            g.fill();
            g.beginPath();
            for (const f of edit.selectedFaces) if (edit.faceLoops[f].every((l) => picked.has(l))) path(f);
            g.fillStyle = 'rgba(255,160,64,0.22)';
            g.fill();
            g.beginPath();
            for (const f of edit.selectedFaces) path(f);
            g.strokeStyle = 'rgba(225,230,240,0.85)';
            g.stroke();
            // edges with both ends selected
            g.beginPath();
            for (const f of edit.selectedFaces) {
                const loops = edit.faceLoops[f];
                loops.forEach((l, i) => {
                    const n = loops[(i + 1) % loops.length];
                    if (!picked.has(l) || !picked.has(n)) return;
                    const [ax, ay] = at(l), [bx, by] = at(n);
                    g.moveTo(ax, ay); g.lineTo(bx, by);
                });
            }
            g.strokeStyle = 'rgba(255,170,80,1)';
            g.lineWidth = 1.5;
            g.stroke();
            g.lineWidth = 1;
            // the corners: unselected dark, selected orange, pinned red
            const dot = (l: number, r: number) => { const [x, y] = at(l); g.rect(x - r, y - r, r * 2, r * 2); };
            for (const [style, test, r] of [
                ['#101114', (l: number) => !picked.has(l) && !edit.uvPinned.has(l), 2],
                ['#ffa040', (l: number) => picked.has(l) && !edit.uvPinned.has(l), 2.5],
                ['#e03a2a', (l: number) => edit.uvPinned.has(l), 3],
            ] as const) {
                g.beginPath();
                for (const f of edit.selectedFaces) for (const l of edit.faceLoops[f]) if (test(l)) dot(l, r);
                g.fillStyle = style;
                g.fill();
            }
        }
        if (this.box) {
            const b = this.box;
            g.setLineDash([4, 3]);
            g.strokeStyle = 'rgba(255,255,255,0.8)';
            g.fillStyle = 'rgba(255,255,255,0.06)';
            const [x, y, bw, bh] = [Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0)];
            g.fillRect(x, y, bw, bh);
            g.strokeRect(x + 0.5, y + 0.5, bw, bh);
            g.setLineDash([]);
        }
    }

    private readonly onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const r = this.canvas.getBoundingClientRect();
        // about the pointer: the point under it stays there
        const px = e.clientX - r.left - r.width / 2, py = e.clientY - r.top - r.height / 2;
        const k = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
        const zoom = Math.min(64, Math.max(0.05, this.zoom * k));
        const f = zoom / this.zoom;
        this.pan = [px - (px - this.pan[0]) * f, py - (py - this.pan[1]) * f];
        this.zoom = zoom;
        this.draw();
    };

    private readonly onPointerDown = (e: PointerEvent) => {
        this.canvas.focus({ preventScroll: true });
        // a middle drag (or Alt and a left one, for a touchpad) pans; a left press selects
        if (e.button === 0 && !e.altKey) {
            const at = this.local(e);
            this.onLeft?.(e, at.x, at.y);
            return;
        }
        if (e.button !== 1 && !(e.button === 0 && e.altKey)) return;
        e.preventDefault();
        try { this.canvas.setPointerCapture(e.pointerId); } catch { /* a pointer that is already gone */ }
        let [lx, ly] = [e.clientX, e.clientY];
        const move = (m: PointerEvent) => {
            this.pan = [this.pan[0] + m.clientX - lx, this.pan[1] + m.clientY - ly];
            [lx, ly] = [m.clientX, m.clientY];
            this.draw();
        };
        const up = () => {
            this.canvas.removeEventListener('pointermove', move);
            this.canvas.removeEventListener('pointerup', up);
            this.canvas.removeEventListener('pointercancel', up);
        };
        this.canvas.addEventListener('pointermove', move);
        this.canvas.addEventListener('pointerup', up);
        this.canvas.addEventListener('pointercancel', up);
    };

    dispose(): void {
        this.resize.disconnect();
        this.element.remove();
    }
}
