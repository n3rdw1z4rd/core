import { onCleanup } from "../cleanup";
import { ensureTheme } from "./theme";
import { DockLayout } from "./docks/layout";
import { moveWindow, resizeWindow, resolve, TITLE_HEIGHT, type Dragged, type Edges, type Rect } from "./docks/windows";
import { COLOR_ACCENT, COLOR_BG, COLOR_BG_ELEVATED, COLOR_BORDER, COLOR_FG, COLOR_FG_MUTED, FONT_MONO, FONT_SIZE_SM } from "./tokens";

/** the resize grips around a window: its edges and corners */
const GRIPS: [string, Edges][] = [
    ["n", { top: true }], ["s", { bottom: true }], ["w", { left: true }], ["e", { right: true }],
    ["nw", { top: true, left: true }], ["ne", { top: true, right: true }], ["sw", { bottom: true, left: true }], ["se", { bottom: true, right: true }],
];

/**
 * A dock window: a titled panel for a DockHost; `id` names it in the host's DockLayout. Drag it by
 * its title or any empty part of it to move it; its edges and corners resize it; the button in
 * its title rolls it up to its title bar.
 */
export const Dock = ({ id, title, children }: { id: string; title: string; children?: any }) => (
    <section className="smoke-dock" data-dock-id={id}>
        <header className="smoke-dock-title">
            <span className="smoke-dock-name">{title}</span>
            <button className="smoke-dock-fold" type="button" aria-label={`Roll up ${title}`} title="Roll up / down" />
        </header>
        <div className="smoke-dock-body"><div className="smoke-dock-content">{children}</div></div>
        {GRIPS.map(([name]) => <div className={`smoke-dock-grip smoke-dock-grip-${name}`} data-grip={name} />)}
    </section>
);

/** what a pointer on a window may land on without that starting a move */
const WIDGETS = "button, input, select, textarea, a, label, summary, canvas, [contenteditable], [data-dock-nodrag], .smoke-dock-grip";

/**
 * Lays its Docks (children) over `center` (the app's main view, which fills the host) by
 * `layout`: free windows whose edges snap to the host's and each other's, moved by their title
 * or any empty part of them, resized by their edges and corners, and rolled up by the button in
 * their title. The last one touched comes to the front, outlined. Narrower than `stackBelow` px
 * (a phone), they stack under the center instead, and a tap on a title rolls one up.
 */
export const DockHost = ({ layout, center, children, stackBelow = 700 }: {
    layout: DockLayout; center: HTMLElement; children?: any; stackBelow?: number;
}) => {
    injectStyle();
    const docks = (Array.isArray(children) ? children.flat(Infinity) : [children])
        .filter((c: unknown): c is HTMLElement => c instanceof HTMLElement && !!c.dataset.dockId);
    const known = new Set(layout.state.get().map((d) => d.id));
    for (const d of docks) if (!known.has(d.dataset.dockId!)) throw new Error(`DockHost: no window "${d.dataset.dockId}" in the layout`);

    const host = <div className="smoke-docks" /> as HTMLElement;
    const guideX = <div className="smoke-dock-guide smoke-dock-guide-x" /> as HTMLElement;
    const guideY = <div className="smoke-dock-guide smoke-dock-guide-y" /> as HTMLElement;
    center.classList.add("smoke-docks-center");
    host.append(center, ...docks, guideX, guideY);

    const elements = new Map(docks.map((el) => [el.dataset.dockId!, el]));
    /** back to front */
    const order = docks.map((el) => el.dataset.dockId!);
    let rects = new Map<string, Rect>();
    let stacked = false;

    const hostRect = (): Rect => ({ x: 0, y: 0, width: host.clientWidth, height: host.clientHeight });
    /** how tall a window's content wants it: its content, its title and its border */
    const naturalHeight = (id: string) => {
        const content = elements.get(id)?.querySelector<HTMLElement>(".smoke-dock-content");
        return content ? content.offsetHeight + TITLE_HEIGHT + 1 : undefined;
    };

    const relayout = () => {
        const state = layout.state.get();
        const { width, height } = hostRect();
        stacked = width > 0 && width < stackBelow;
        host.classList.toggle("smoke-docks-stacked", stacked);

        for (const d of state) {
            const el = elements.get(d.id);
            if (!el) continue;
            el.classList.toggle("smoke-dock-folded", d.collapsed);
            const fold = el.querySelector(".smoke-dock-fold");
            if (fold) fold.textContent = d.collapsed ? "▸" : "▾";
        }

        if (stacked) {
            for (const [id, el] of elements) el.style.cssText = `order: ${state.findIndex((d) => d.id === id) + 1}`;
            return;
        }
        if (!width || !height) return;

        rects = resolve(state, hostRect(), naturalHeight);
        for (const [id, el] of elements) {
            const r = rects.get(id);
            if (!r) continue;
            el.style.cssText = `left: ${r.x}px; top: ${r.y}px; width: ${r.width}px; height: ${r.height}px; z-index: ${10 + order.indexOf(id)}`;
        }
    };

    const unsubscribe = layout.state.subscribe(() => relayout());
    // (the host resizing, or a window's content growing or shrinking)
    const observer = new ResizeObserver(() => relayout());
    observer.observe(host);
    for (const el of elements.values()) {
        const content = el.querySelector(".smoke-dock-content");
        if (content) observer.observe(content);
    }
    onCleanup(host, () => { unsubscribe(); observer.disconnect(); });

    /** brings window `id` to the front, outlined as the one in use */
    const focus = (id: string) => {
        order.splice(order.indexOf(id), 1);
        order.push(id);
        for (const [other, el] of elements) el.classList.toggle("smoke-dock-active", other === id);
        relayout();
    };

    const showGuides = (guides: Dragged["guides"]) => {
        const x = guides.find((g) => g.axis === "x"), y = guides.find((g) => g.axis === "y");
        guideX.style.display = x ? "block" : "none";
        if (x) guideX.style.left = `${x.at}px`;
        guideY.style.display = y ? "block" : "none";
        if (y) guideY.style.top = `${y.at}px`;
    };

    // rolling up: the title's button, or (stacked, on a phone) a tap on the title
    host.addEventListener("click", (e) => {
        const target = e.target as HTMLElement;
        const button = target.closest(".smoke-dock-fold") ?? (stacked ? target.closest(".smoke-dock-title") : null);
        const id = button?.closest<HTMLElement>(".smoke-dock")?.dataset.dockId;
        if (id) layout.toggle(id);
    });

    host.addEventListener("pointerdown", (e) => {
        const target = e.target as HTMLElement;
        const dock = target.closest<HTMLElement>(".smoke-dock");
        if (!dock || stacked) return;
        const id = dock.dataset.dockId!;
        focus(id);
        if (e.button !== 0) return;

        const grip = target.closest<HTMLElement>(".smoke-dock-grip");
        if (grip) { drag(e, id, GRIPS.find(([n]) => n === grip.dataset.grip)![1]); return; }
        if (target.closest(WIDGETS) || onScrollbar(e, target)) return;
        drag(e, id, null);
    });

    /** a move (edges: null) or a resize, from where the window is now; Escape puts it back */
    const drag = (e: PointerEvent, id: string, edges: Edges | null) => {
        const el = e.target as HTMLElement;
        const before = layout.state.get();
        const startRects = new Map(rects);
        const sx = e.clientX, sy = e.clientY;
        let started = !!edges;
        const dock = elements.get(id)!;
        if (edges) e.preventDefault();
        el.setPointerCapture(e.pointerId);

        const onMove = (m: PointerEvent) => {
            const dx = m.clientX - sx, dy = m.clientY - sy;
            // (a move starts once the pointer has gone a little way: a click stays a click)
            if (!started && Math.hypot(dx, dy) < 4) return;
            if (!started) { started = true; window.getSelection()?.removeAllRanges(); }
            dock.classList.add("smoke-dock-moving");
            host.classList.add("smoke-docks-dragging");
            const done = edges
                ? resizeWindow(before, startRects, hostRect(), id, edges, dx, dy)
                : moveWindow(before, startRects, hostRect(), id, dx, dy);
            showGuides(done.guides);
            layout.state.set(done.docks);
        };
        const end = (keep: boolean) => {
            el.removeEventListener("pointermove", onMove);
            el.removeEventListener("pointerup", onUp);
            el.removeEventListener("pointercancel", onCancel);
            window.removeEventListener("keydown", onKey, true);
            dock.classList.remove("smoke-dock-moving");
            host.classList.remove("smoke-docks-dragging");
            showGuides([]);
            if (!keep && started) layout.state.set(before);
        };
        const onUp = () => end(true);
        const onCancel = () => end(false);
        const onKey = (k: KeyboardEvent) => {
            if (k.key !== "Escape") return;
            k.preventDefault();
            k.stopPropagation();
            end(false);
        };
        el.addEventListener("pointermove", onMove);
        el.addEventListener("pointerup", onUp);
        el.addEventListener("pointercancel", onCancel);
        window.addEventListener("keydown", onKey, true);
    };

    queueMicrotask(relayout);
    return host;
};

/** whether a pointer is on an element's own scrollbar */
function onScrollbar(e: PointerEvent, el: HTMLElement): boolean {
    const r = el.getBoundingClientRect();
    return (el.offsetWidth - el.clientWidth > 0 && e.clientX > r.left + el.clientLeft + el.clientWidth)
        || (el.offsetHeight - el.clientHeight > 0 && e.clientY > r.top + el.clientTop + el.clientHeight);
}

let styled = false;
function injectStyle() {
    ensureTheme();
    if (styled || typeof document === "undefined") return;
    styled = true;
    const style = document.createElement("style");
    style.id = "smoke-docks-style";
    const glass = (c: string, n: number) => `color-mix(in srgb, ${c} ${n}%, transparent)`;
    style.textContent = `
.smoke-docks { position: relative; overflow: hidden; min-width: 0; min-height: 0; }
.smoke-docks > .smoke-docks-center { position: absolute; inset: 0; }
.smoke-docks > .smoke-dock { position: absolute; box-sizing: border-box; }
.smoke-dock { display: flex; flex-direction: column; color: ${COLOR_FG}; font-family: ${FONT_MONO}; margin: 0; overflow: hidden;
  background: ${glass(COLOR_BG, 82)}; backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
  border: 1px solid ${COLOR_BORDER}; border-radius: 6px; box-shadow: 0 4px 18px rgba(0, 0, 0, .35); }
.smoke-dock-active { border-color: ${glass(COLOR_ACCENT, 70)}; }
.smoke-dock-moving { border-color: ${COLOR_ACCENT}; box-shadow: 0 0 0 1px ${COLOR_ACCENT}, 0 8px 28px rgba(0, 0, 0, .45); }
.smoke-dock-title { flex: none; height: ${TITLE_HEIGHT - 1}px; display: flex; align-items: center; gap: 6px; padding: 0 4px 0 10px;
  background: ${glass(COLOR_BG_ELEVATED, 85)}; color: ${COLOR_FG_MUTED}; font-size: ${FONT_SIZE_SM}; cursor: grab; user-select: none; }
.smoke-dock-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; letter-spacing: .03em; }
.smoke-dock-fold { flex: none; width: 20px; height: 20px; padding: 0; border: 0; border-radius: 3px; background: none;
  color: inherit; font: inherit; line-height: 1; cursor: pointer; }
.smoke-dock-fold:hover { background: ${COLOR_BG}; color: ${COLOR_FG}; }
.smoke-dock-body { flex: 1; min-height: 0; overflow: auto; }
.smoke-dock-folded .smoke-dock-body { display: none; }
.smoke-docks-dragging { user-select: none; }
.smoke-docks-dragging .smoke-dock-moving, .smoke-docks-dragging .smoke-dock-moving * { cursor: grabbing; }
.smoke-dock-grip { position: absolute; z-index: 2; touch-action: none; }
.smoke-dock-grip-n, .smoke-dock-grip-s { left: 8px; right: 8px; height: 5px; cursor: ns-resize; }
.smoke-dock-grip-n { top: 0; } .smoke-dock-grip-s { bottom: 0; }
.smoke-dock-grip-w, .smoke-dock-grip-e { top: 8px; bottom: 8px; width: 5px; cursor: ew-resize; }
.smoke-dock-grip-w { left: 0; } .smoke-dock-grip-e { right: 0; }
.smoke-dock-grip-nw, .smoke-dock-grip-ne, .smoke-dock-grip-sw, .smoke-dock-grip-se { width: 10px; height: 10px; }
.smoke-dock-grip-nw { left: 0; top: 0; cursor: nwse-resize; } .smoke-dock-grip-se { right: 0; bottom: 0; cursor: nwse-resize; }
.smoke-dock-grip-ne { right: 0; top: 0; cursor: nesw-resize; } .smoke-dock-grip-sw { left: 0; bottom: 0; cursor: nesw-resize; }
.smoke-dock-folded .smoke-dock-grip-n, .smoke-dock-folded .smoke-dock-grip-s, .smoke-dock-folded .smoke-dock-grip-nw,
.smoke-dock-folded .smoke-dock-grip-ne, .smoke-dock-folded .smoke-dock-grip-sw, .smoke-dock-folded .smoke-dock-grip-se { display: none; }
.smoke-dock-guide { position: absolute; z-index: 1000; display: none; pointer-events: none; background: ${COLOR_ACCENT}; opacity: .8; }
.smoke-dock-guide-x { top: 0; bottom: 0; width: 1px; margin-left: -.5px; }
.smoke-dock-guide-y { left: 0; right: 0; height: 1px; margin-top: -.5px; }
.smoke-docks-stacked { display: flex; flex-direction: column; overflow: auto; }
.smoke-docks-stacked > .smoke-docks-center { position: relative; inset: auto; flex: none; height: var(--smoke-docks-center-height, 55vh); }
.smoke-docks-stacked > .smoke-dock { position: relative; flex: none; border-radius: 0; box-shadow: none; backdrop-filter: none; }
.smoke-docks-stacked .smoke-dock-title { cursor: pointer; }
.smoke-docks-stacked .smoke-dock-grip { display: none; }
`;
    document.head.append(style);
}
