import { Signal } from "../../signal";
import { onCleanup } from "../cleanup";
import { injectStyle } from "./style";
import { COLOR_ACCENT, COLOR_BG_ELEVATED, COLOR_BORDER, COLOR_FG, COLOR_FG_MUTED, FONT_SIZE_SM, RADIUS_SM, SPACING_XS } from "./tokens";

/** One row of a `Tree`, and the rows under it. */
export interface TreeNode {
    /** unique in the tree; what `selected` holds */
    id: string;
    label: string;
    /** muted text after the label ("3 objects · hidden") */
    info?: string;
    /** the rows under it. A node with `children` (even `[]`) can fold, and take rows dropped on it */
    children?: TreeNode[];
    /** shows dimmed, with its eye shut (see `onToggleHidden`) */
    hidden?: boolean;
}

/**
 * A tree of rows that fold, from data: the app passes `nodes` (a Signal, rebuilt at most once a
 * frame when it changes) and gets events back, so no app types live here.
 *
 * - A click selects a row (`selected`); a double click or Enter runs `onActivate`.
 * - The arrow keys move (Up / Down), fold and unfold (Left / Right); F2 renames (`onRename`).
 * - With `onToggleHidden`, each row has an eye button.
 * - With `onMove`, rows can be dragged onto a row with `children` (into it, at the end) or onto the
 *   list's empty end (out to the top level, `parent` null). A row can't be dropped into itself.
 * - `filter` adds a search box: matching rows show flat, whatever their depth.
 * - Past `maxRows` (default 500) the rest are summarized, so a huge tree doesn't bog the page.
 *
 * After voxel-editor's `ScenePanel` (branch `object-mode`) and apparatus's `Hierarchy` (also in ng).
 */
export const Tree = ({ label, nodes, selected, filter, maxRows = 500, onActivate, onRename, onToggleHidden, onMove }: {
    label: string;
    nodes: Signal<TreeNode[]>;
    selected: Signal<string | null>;
    filter?: boolean;
    maxRows?: number;
    onActivate?: (id: string) => void;
    onRename?: (id: string, name: string) => void;
    onToggleHidden?: (id: string) => void;
    onMove?: (id: string, parent: string | null) => void;
}) => {
    injectStyle("smoke-tree", CSS);
    const query = new Signal("");
    const folded = new Set<string>();
    const rows = new Map<string, HTMLElement>();
    const list = <div className="smoke-tree-list" role="tree" aria-label={label} /> as HTMLElement;
    let dragging: string | null = null;
    /** each id's ancestors, from the last build, to refuse a drop into itself */
    let parents = new Map<string, string | null>();

    const isWithin = (id: string, ancestor: string) => {
        for (let at: string | null | undefined = id; at; at = parents.get(at)) if (at === ancestor) return true;
        return false;
    };

    const row = (node: TreeNode, depth: number, flat: boolean): HTMLElement => {
        const foldable = !!node.children && node.children.length > 0 && !flat;
        const open = !folded.has(node.id);
        const el = (
            <div className={`smoke-tree-row${node.hidden ? " smoke-tree-hidden" : ""}`} role="treeitem" tabIndex={-1}
                data-id={node.id} aria-selected="false" aria-level={String(depth + 1)}
                style={{ paddingLeft: `${4 + depth * 14}px` }}>
                <span className="smoke-tree-fold" aria-hidden="true">{foldable ? (open ? "▾" : "▸") : ""}</span>
                <span className="smoke-tree-label">{node.label}</span>
                {node.info ? <span className="smoke-tree-info">{node.info}</span> : ""}
            </div>
        ) as HTMLElement;
        if (foldable) el.setAttribute("aria-expanded", String(open));

        el.addEventListener("click", (e) => {
            if ((e.target as HTMLElement).classList.contains("smoke-tree-fold") && foldable) { toggle(node.id); return; }
            selected.set(node.id);
        });
        el.addEventListener("dblclick", () => onActivate?.(node.id));

        if (onToggleHidden) {
            const eye = (
                <button type="button" className="smoke-tree-eye" aria-pressed={String(!node.hidden)}
                    title={node.hidden ? "Show" : "Hide"} aria-label={node.hidden ? "Show" : "Hide"}>{node.hidden ? "○" : "●"}</button>
            ) as HTMLButtonElement;
            eye.addEventListener("click", (e) => { e.stopPropagation(); onToggleHidden(node.id); });
            el.prepend(eye);
        }

        if (onMove) {
            el.draggable = true;
            el.addEventListener("dragstart", (e) => { dragging = node.id; e.dataTransfer?.setData("text/plain", node.id); el.classList.add("smoke-tree-dragging"); });
            el.addEventListener("dragend", () => { dragging = null; el.classList.remove("smoke-tree-dragging"); });
            if (node.children) {
                const accepts = () => !!dragging && !isWithin(node.id, dragging);
                el.addEventListener("dragover", (e) => { if (accepts()) { e.preventDefault(); e.stopPropagation(); el.classList.add("smoke-tree-drop"); } });
                el.addEventListener("dragleave", () => el.classList.remove("smoke-tree-drop"));
                el.addEventListener("drop", (e) => {
                    el.classList.remove("smoke-tree-drop");
                    if (!accepts()) return;
                    e.preventDefault(); e.stopPropagation();
                    onMove(dragging!, node.id);
                });
            }
        }
        rows.set(node.id, el);
        return el;
    };

    const toggle = (id: string) => {
        if (folded.has(id)) folded.delete(id); else folded.add(id);
        rebuild();
        rows.get(id)?.focus();
    };

    const rebuild = () => {
        rows.clear();
        parents = new Map();
        const q = query.get().trim().toLowerCase();
        const out: HTMLElement[] = [];
        let total = 0;
        const visit = (list: TreeNode[], depth: number, parent: string | null, shown: boolean) => {
            for (const node of list) {
                total++;
                parents.set(node.id, parent);
                const match = q ? node.label.toLowerCase().includes(q) : shown;
                if (match && out.length < maxRows) out.push(row(node, q ? 0 : depth, !!q));
                if (node.children) visit(node.children, depth + 1, node.id, shown && !folded.has(node.id));
            }
        };
        visit(nodes.get(), 0, null, true);

        if (total === 0) out.push(<span className="smoke-tree-note">Empty</span> as HTMLElement);
        else if (out.length === 0) out.push(<span className="smoke-tree-note">Nothing matches</span> as HTMLElement);
        else if (out.length >= maxRows && total > maxRows) out.push(<span className="smoke-tree-note">{`The first ${maxRows} of ${total} shown${filter ? ": filter to narrow" : ""}`}</span> as HTMLElement);
        list.replaceChildren(...out);
        mark();
    };

    const mark = () => {
        const id = selected.get();
        for (const [rid, el] of rows) {
            const on = rid === id;
            el.classList.toggle("smoke-tree-selected", on);
            el.setAttribute("aria-selected", String(on));
            el.tabIndex = on ? 0 : -1;
        }
        // (one row is in the Tab order: the selected one, else the first)
        const current = (id ? rows.get(id) : undefined);
        if (current) current.scrollIntoView?.({ block: "nearest" });
        else { const first = rows.values().next().value; if (first) first.tabIndex = 0; }
    };

    // (bursts of changes, one rebuild a frame)
    let queued = false;
    const schedule = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; rebuild(); });
    };

    list.addEventListener("keydown", (e) => {
        const el = (e.target as HTMLElement).closest<HTMLElement>(".smoke-tree-row");
        const id = el?.dataset.id;
        if (!el || !id) return;
        const all = [...rows.values()];
        const i = all.indexOf(el);
        const go = (to: HTMLElement | undefined) => { if (to) { selected.set(to.dataset.id!); to.focus(); } };
        if (e.key === "ArrowDown") go(all[i + 1]);
        else if (e.key === "ArrowUp") go(all[i - 1]);
        else if (e.key === "Home") go(all[0]);
        else if (e.key === "End") go(all[all.length - 1]);
        else if (e.key === "ArrowRight" && el.getAttribute("aria-expanded") === "false") toggle(id);
        else if (e.key === "ArrowLeft" && el.getAttribute("aria-expanded") === "true") toggle(id);
        else if (e.key === "ArrowLeft") { const p = parents.get(id); if (p) go(rows.get(p)); }
        else if (e.key === "Enter") onActivate?.(id);
        else if (e.key === "F2" && onRename) rename(el, id);
        else return;
        e.preventDefault();
        e.stopPropagation();
    });

    const rename = (el: HTMLElement, id: string) => {
        const labelEl = el.querySelector<HTMLElement>(".smoke-tree-label")!;
        const before = labelEl.textContent ?? "";
        const input = <input className="smoke-tree-rename" value={before} aria-label="Name" /> as HTMLInputElement;
        let done = false;
        const finish = (keep: boolean) => {
            if (done) return;
            done = true;
            input.replaceWith(labelEl);
            if (keep && input.value !== before) onRename!(id, input.value);
            el.focus();
        };
        input.addEventListener("keydown", (e) => {
            e.stopPropagation();
            if (e.key === "Enter") { e.preventDefault(); finish(true); }
            else if (e.key === "Escape") { e.preventDefault(); finish(false); }
        });
        input.addEventListener("blur", () => finish(true));
        input.addEventListener("click", (e) => e.stopPropagation());
        labelEl.replaceWith(input);
        input.focus();
        input.select();
    };

    if (onMove) {
        // (dropped on the list's empty end: out to the top)
        list.addEventListener("dragover", (e) => { if (dragging) e.preventDefault(); });
        list.addEventListener("drop", (e) => { if (!dragging) return; e.preventDefault(); onMove(dragging, null); });
    }

    const root = (
        <div className="smoke-tree">
            {filter
                ? <input className="smoke-tree-filter" type="search" placeholder="Filter" aria-label={`Filter ${label}`}
                    onInput={(ev: Event) => query.set((ev.target as HTMLInputElement).value)} />
                : ""}
            {list}
        </div>
    ) as HTMLElement;

    rebuild();
    onCleanup(root, nodes.subscribe(schedule));
    onCleanup(root, query.subscribe(schedule));
    onCleanup(root, selected.subscribe(mark));
    return root;
};

const CSS = `
.smoke-tree { display: flex; flex-direction: column; gap: ${SPACING_XS}; min-height: 0; }
.smoke-tree-filter { font: inherit; color: ${COLOR_FG}; background: ${COLOR_BG_ELEVATED}; border: 1px solid ${COLOR_BORDER};
  border-radius: ${RADIUS_SM}; padding: 3px 6px; }
.smoke-tree-list { overflow: auto; min-height: 0; }
.smoke-tree-row { display: flex; align-items: center; gap: 4px; min-height: 24px; padding-right: 6px; border-radius: ${RADIUS_SM};
  color: ${COLOR_FG}; cursor: pointer; user-select: none; white-space: nowrap; }
.smoke-tree-row:hover { background: color-mix(in srgb, ${COLOR_FG} 8%, transparent); }
.smoke-tree-row:focus-visible { outline: 2px solid ${COLOR_ACCENT}; outline-offset: -2px; }
.smoke-tree-selected { background: color-mix(in srgb, ${COLOR_ACCENT} 28%, transparent); }
.smoke-tree-selected:hover { background: color-mix(in srgb, ${COLOR_ACCENT} 36%, transparent); }
.smoke-tree-hidden .smoke-tree-label, .smoke-tree-hidden .smoke-tree-info { opacity: 0.45; }
.smoke-tree-fold { flex: none; width: 12px; text-align: center; color: ${COLOR_FG_MUTED}; }
.smoke-tree-label { overflow: hidden; text-overflow: ellipsis; }
.smoke-tree-info { margin-left: auto; padding-left: 8px; color: ${COLOR_FG_MUTED}; font-size: ${FONT_SIZE_SM}; }
.smoke-tree-eye { flex: none; width: 20px; height: 20px; padding: 0; border: 0; background: none; color: ${COLOR_FG_MUTED};
  font-size: 10px; cursor: pointer; }
.smoke-tree-eye:hover { color: ${COLOR_FG}; }
.smoke-tree-rename { font: inherit; color: ${COLOR_FG}; background: ${COLOR_BG_ELEVATED}; border: 1px solid ${COLOR_ACCENT};
  border-radius: ${RADIUS_SM}; padding: 0 4px; min-width: 0; flex: 1; }
.smoke-tree-dragging { opacity: 0.5; }
.smoke-tree-drop { outline: 2px dashed ${COLOR_ACCENT}; outline-offset: -2px; }
.smoke-tree-note { display: block; padding: 4px 6px; color: ${COLOR_FG_MUTED}; font-size: ${FONT_SIZE_SM}; }
`;
