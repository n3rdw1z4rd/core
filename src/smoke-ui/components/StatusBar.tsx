import { Signal } from "../../signal";
import { onCleanup } from "../cleanup";
import { injectStyle } from "./style";
import { COLOR_BG_ELEVATED, COLOR_BORDER, COLOR_DANGER, COLOR_FG, COLOR_FG_MUTED, FONT_SIZE_SM, SPACING_MD, SPACING_SM, SPACING_XS } from "./tokens";

/** What a status bar's `message` holds: text, or text marked as an error. */
export type StatusMessage = string | { text: string; error?: boolean } | null | undefined;

/**
 * A one-line bar of readouts, `·`-separated: a strip along the bottom of an app (or `inline`,
 * as a line in a panel). Each child is one item. An item passed as text or a Signal (not wrapped
 * in an element) takes no room and no separator while it's empty. `message` shows first (in red when it's an error), `hint` last, muted and pushed to
 * the far end, and the first to be cut short when there isn't room.
 *
 * After voxel-editor's `StatusBar` and apparatus's `Stats` (also in ng and particles); voxel-crawler's
 * `PerfLine` is one item.
 */
export const StatusBar = <M extends StatusMessage, H extends string>({ message, hint, inline, children }: {
    message?: Signal<M>;
    hint?: string | Signal<H>;
    inline?: boolean;
    children?: any;
}) => {
    injectStyle("smoke-status", CSS);
    const items = <span className="smoke-status-items" /> as HTMLElement;
    for (const child of flat(children)) {
        items.append(<span className="smoke-status-item">{child}</span> as HTMLElement);
    }
    const bar = (
        <div className={`smoke-status${inline ? " smoke-status-inline" : ""}`} role="status" aria-live="polite">{items}</div>
    ) as HTMLElement;

    if (message) {
        const text = <span className="smoke-status-message" /> as HTMLElement;
        bar.prepend(text);
        onCleanup(bar, message.subscribe((m) => {
            text.textContent = typeof m === "string" ? m : m?.text ?? "";
            text.classList.toggle("smoke-status-error", typeof m === "object" && !!m?.error);
        }));
    }
    if (hint !== undefined) bar.append(<span className="smoke-status-hint">{hint}</span> as HTMLElement);
    return bar;
};

function flat(children: any): any[] {
    if (children === undefined || children === null || children === false) return [];
    return Array.isArray(children) ? children.flatMap(flat) : [children];
}

const CSS = `
.smoke-status { display: flex; align-items: baseline; gap: ${SPACING_MD}; min-width: 0; padding: ${SPACING_XS} ${SPACING_SM};
  font-size: ${FONT_SIZE_SM}; color: ${COLOR_FG}; background: ${COLOR_BG_ELEVATED}; border-top: 1px solid ${COLOR_BORDER};
  white-space: nowrap; font-variant-numeric: tabular-nums; }
.smoke-status-inline { padding: 0; background: none; border: 0; }
.smoke-status-items { display: flex; gap: ${SPACING_XS}; flex: none; }
.smoke-status-item:empty { display: none; }
.smoke-status-item:not(:empty) ~ .smoke-status-item:not(:empty)::before { content: "·"; margin-right: ${SPACING_XS}; color: ${COLOR_FG_MUTED}; }
.smoke-status-message { flex: none; }
.smoke-status-message:empty { display: none; }
.smoke-status-error { color: ${COLOR_DANGER}; }
.smoke-status-hint { margin-left: auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: ${COLOR_FG_MUTED}; }
`;
