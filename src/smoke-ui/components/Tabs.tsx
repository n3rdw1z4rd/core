import { Signal } from "../../signal";
import { COLOR_ACCENT, COLOR_BG, COLOR_BG_ELEVATED, COLOR_BORDER, COLOR_FG, COLOR_FG_MUTED, FONT_SIZE_SM } from "./tokens";
import { injectStyle } from "./style";

export interface TabPage {
    /** what `selected` holds while it's showing */
    id: string,
    /** its tab's text (default: its id) */
    label?: string,
    content: Node,
}

/**
 * A strip of tabs over pages, one page showing at a time: the one `selected` names (a signal,
 * so the app can open a tab, or keep the last one). Arrow keys move along the strip, Home and End
 * go to its ends.
 */
export const Tabs = ({ pages, selected = new Signal(pages[0]?.id ?? "") }: { pages: TabPage[]; selected?: Signal<string> }) => {
    injectStyle("smoke-tabs", CSS);
    const strip = <div className="smoke-tabs-strip" role="tablist" /> as HTMLElement;
    const root = <div className="smoke-tabs">{strip}</div> as HTMLElement;

    const buttons = pages.map((p) => {
        const button = <button type="button" role="tab" className="smoke-tab">{p.label ?? p.id}</button> as HTMLButtonElement;
        button.addEventListener("click", () => selected.set(p.id));
        const page = <div className="smoke-tab-page" role="tabpanel" aria-label={p.label ?? p.id}>{p.content}</div> as HTMLElement;
        strip.append(button);
        root.append(page);
        selected.subscribe((id) => {
            const on = id === p.id;
            button.setAttribute("aria-selected", String(on));
            button.tabIndex = on ? 0 : -1;
            page.hidden = !on;
        });
        return button;
    });

    // (one tab is in the Tab order; the arrows move between them)
    strip.addEventListener("keydown", (e) => {
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (i < 0) return;
        const to = e.key === "ArrowRight" ? (i + 1) % buttons.length
            : e.key === "ArrowLeft" ? (i - 1 + buttons.length) % buttons.length
            : e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : -1;
        if (to < 0) return;
        e.preventDefault();
        buttons[to].focus();
        buttons[to].click();
    });

    // (a selection naming no page: the first)
    if (!pages.some((p) => p.id === selected.get()) && pages[0]) selected.set(pages[0].id);
    return root;
};

const CSS = `
.smoke-tabs-strip { display: flex; gap: 2px; overflow-x: auto; scrollbar-width: none; border-bottom: 1px solid ${COLOR_BORDER}; margin-bottom: 10px; }
.smoke-tabs-strip::-webkit-scrollbar { display: none; }
.smoke-tab { flex: none; font: inherit; font-size: ${FONT_SIZE_SM}; color: ${COLOR_FG_MUTED}; background: ${COLOR_BG_ELEVATED};
  border: 1px solid ${COLOR_BORDER}; border-bottom: 0; border-radius: 5px 5px 0 0; padding: 4px 12px; cursor: pointer; white-space: nowrap; }
.smoke-tab:hover { color: ${COLOR_FG}; }
.smoke-tab[aria-selected="true"] { color: ${COLOR_BG}; background: ${COLOR_ACCENT}; border-color: ${COLOR_ACCENT}; }
.smoke-tab:focus-visible { outline: 2px solid ${COLOR_ACCENT}; outline-offset: 1px; }
`;
