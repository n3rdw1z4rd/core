import { Signal } from "../../signal";
import { onCleanup } from "../cleanup";
import { injectStyle } from "./style";
import { COLOR_ACCENT, COLOR_BG, COLOR_BG_ELEVATED, COLOR_BORDER, COLOR_FG, COLOR_FG_MUTED, FONT_SIZE_SM, RADIUS_MD, RADIUS_SM, SPACING_XS } from "./tokens";

/** One entry of a `Menu`: an item, a separator line, or a muted note ("No recent documents"). */
export type MenuEntry =
    | {
        label: string;
        /** runs when it's picked (the menu closes first) */
        onSelect?: () => void;
        /** shown at the right, muted ("Ctrl+S") */
        shortcut?: string;
        title?: string;
        disabled?: boolean;
        /** a submenu; a function is called each time it opens (e.g. a Recent list) */
        items?: MenuEntry[] | (() => MenuEntry[]);
    }
    | "separator"
    | { note: string };

/**
 * A button that drops down a menu, with submenus: built from data, so a menu is a list of entries.
 * A click elsewhere or Escape closes it; the arrow keys move through it and in and out of
 * submenus, Enter picks. `align: "end"` lines the menu up with the button's right edge, and opens
 * submenus to the left (for a menu at the right of a toolbar). `label` may be a Signal (a document
 * name with a • when it's edited). `items` may be a function, called each time the menu opens.
 *
 * After voxel-editor's `FileMenu` (`src/ui/FileMenu.tsx`).
 */
export const Menu = <L extends string>({ label, items, title, align = "start" }: {
    label: string | Signal<L>;
    items: MenuEntry[] | (() => MenuEntry[]);
    title?: string;
    align?: "start" | "end";
}) => {
    injectStyle("smoke-menu", CSS);
    const open = new Signal(false);
    const button = (
        <button type="button" className="smoke-menu-button" aria-haspopup="menu" aria-expanded="false" title={title ?? ""}>
            <span className="smoke-menu-label">{label}</span><span className="smoke-menu-caret" aria-hidden="true">▾</span>
        </button>
    ) as HTMLButtonElement;
    const root = <div className={`smoke-menu smoke-menu-${align}`}>{button}</div> as HTMLElement;
    let panel: HTMLElement | null = null;
    const back = align === "end" ? "ArrowRight" : "ArrowLeft";
    const into = align === "end" ? "ArrowLeft" : "ArrowRight";

    const close = () => open.set(false);
    const build = (entries: MenuEntry[], name: string): HTMLElement => {
        const list = <div className="smoke-menu-list" role="menu" aria-label={name} /> as HTMLElement;
        for (const entry of entries) {
            if (entry === "separator") { list.append(<div className="smoke-menu-separator" role="separator" /> as HTMLElement); continue; }
            if ("note" in entry) { list.append(<span className="smoke-menu-note">{entry.note}</span> as HTMLElement); continue; }
            const sub = entry.items;
            const item = (
                <button type="button" role="menuitem" className="smoke-menu-item" title={entry.title ?? ""}>
                    <span>{entry.label}</span><span className="smoke-menu-shortcut">{sub ? (align === "end" ? "◂" : "▸") : entry.shortcut ?? ""}</span>
                </button>
            ) as HTMLButtonElement;
            item.disabled = !!entry.disabled;
            if (!sub) {
                item.addEventListener("click", () => { close(); button.focus(); entry.onSelect?.(); });
                list.append(item);
                continue;
            }
            // (a submenu: built when it opens, so a function's list is fresh)
            item.setAttribute("aria-haspopup", "menu");
            item.setAttribute("aria-expanded", "false");
            const anchor = <div className="smoke-menu-anchor">{item}</div> as HTMLElement;
            let child: HTMLElement | null = null;
            const show = (focus: boolean) => {
                for (const other of list.querySelectorAll<HTMLElement>(":scope > .smoke-menu-anchor")) if (other !== anchor) other.dispatchEvent(new Event("smoke-menu-hide"));
                if (!child) {
                    child = build(typeof sub === "function" ? sub() : sub, entry.label);
                    child.classList.add("smoke-menu-sub");
                    anchor.append(child);
                    item.setAttribute("aria-expanded", "true");
                }
                if (focus) child.querySelector<HTMLElement>(".smoke-menu-item:not(:disabled)")?.focus();
            };
            const hide = () => { child?.remove(); child = null; item.setAttribute("aria-expanded", "false"); };
            anchor.addEventListener("smoke-menu-hide", hide);
            anchor.addEventListener("pointerenter", () => show(false));
            anchor.addEventListener("pointerleave", hide);
            item.addEventListener("click", () => show(true));
            item.addEventListener("keydown", (e) => { if (e.key === into) { e.preventDefault(); e.stopPropagation(); show(true); } });
            anchor.addEventListener("keydown", (e) => {
                if (e.key !== back || !child) return;
                // (from inside it; or from its own item, when it has nothing to move to: only notes,
                // or only disabled items, so the focus stayed on the item when it opened)
                const empty = !child.querySelector(".smoke-menu-item:not(:disabled)");
                if (child.contains(document.activeElement) || (empty && document.activeElement === item)) { e.preventDefault(); e.stopPropagation(); hide(); item.focus(); }
            });
            list.append(anchor);
        }
        return list;
    };

    button.addEventListener("click", () => open.set(!open.get()));
    button.addEventListener("keydown", (e) => { if (e.key === "ArrowDown" && !open.get()) { e.preventDefault(); open.set(true); } });
    onCleanup(root, open.subscribe((on) => {
        button.setAttribute("aria-expanded", String(on));
        panel?.remove();
        panel = null;
        if (!on) return;
        panel = build(typeof items === "function" ? items() : items, typeof label === "string" ? label : label.get());
        root.append(panel);
        panel.querySelector<HTMLElement>(".smoke-menu-item:not(:disabled)")?.focus();
    }));

    // (a click anywhere else closes it)
    const outside = (e: PointerEvent) => { if (open.get() && !root.contains(e.target as Node)) close(); };
    document.addEventListener("pointerdown", outside);
    onCleanup(root, () => document.removeEventListener("pointerdown", outside));

    root.addEventListener("keydown", (e) => {
        if (!open.get()) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); button.focus(); return; }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
        // (moves within the list the focus is in)
        const list = (document.activeElement as HTMLElement | null)?.closest(".smoke-menu-list");
        if (!list) return;
        const items = [...list.querySelectorAll<HTMLElement>(":scope > .smoke-menu-item:not(:disabled), :scope > .smoke-menu-anchor > .smoke-menu-item:not(:disabled)")];
        const i = items.indexOf(document.activeElement as HTMLElement);
        const to = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1
            : (i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
        e.preventDefault();
        e.stopPropagation();
        items[to]?.focus();
    });
    return root;
};

/** One option of a `Select`. */
export interface SelectOption { value: string; label: string; title?: string; disabled?: boolean }

/**
 * A dropdown list in the theme's look (a styled native `<select>`, so phones show their own
 * picker). Bind it to `signal`, or leave that out and use `onPick` for a menu of actions, which
 * shows `placeholder` again after each pick ("Examples", "Load…").
 *
 * After apparatus's `ExamplesMenu` (`src/graph/main.tsx`).
 */
export const Select = ({ options, signal, placeholder, onPick, title, label }: {
    options: SelectOption[] | Signal<SelectOption[]>;
    signal?: Signal<string>;
    placeholder?: string;
    onPick?: (value: string) => void;
    title?: string;
    /** its accessible name, when no visible label says what it is */
    label?: string;
}) => {
    injectStyle("smoke-menu", CSS);
    const select = <select className="smoke-select" title={title ?? ""} aria-label={label ?? placeholder ?? ""} /> as HTMLSelectElement;
    const fill = (list: SelectOption[]) => {
        const head = placeholder !== undefined
            ? [<option value="" disabled={true}>{placeholder}</option> as HTMLOptionElement]
            : [];
        select.replaceChildren(...head, ...list.map((o) => {
            const option = <option value={o.value} title={o.title ?? ""}>{o.label}</option> as HTMLOptionElement;
            option.disabled = !!o.disabled;
            return option;
        }));
        select.value = signal ? signal.get() : "";
    };
    if (options instanceof Signal) onCleanup(select, options.subscribe(fill)); else fill(options);
    if (signal) onCleanup(select, signal.subscribe((v) => { if (select.value !== v) select.value = v; }));
    select.addEventListener("change", () => {
        const value = select.value;
        if (signal) signal.set(value); else select.value = "";
        onPick?.(value);
    });
    return select;
};

const CSS = `
.smoke-menu { position: relative; display: inline-block; }
.smoke-menu-button, .smoke-select { font: inherit; font-size: ${FONT_SIZE_SM}; color: ${COLOR_FG}; background: ${COLOR_BG_ELEVATED};
  border: 1px solid ${COLOR_BORDER}; border-radius: ${RADIUS_SM}; padding: 3px 8px; cursor: pointer; }
.smoke-menu-button { display: inline-flex; align-items: center; gap: 6px; }
.smoke-menu-button:hover, .smoke-select:hover { border-color: ${COLOR_FG_MUTED}; }
.smoke-menu-button:focus-visible, .smoke-select:focus-visible { outline: 2px solid ${COLOR_ACCENT}; outline-offset: -1px; }
.smoke-menu-caret { color: ${COLOR_FG_MUTED}; font-size: 10px; }
.smoke-menu > .smoke-menu-list { position: absolute; top: calc(100% + 4px); z-index: 100; }
.smoke-menu-start > .smoke-menu-list { left: 0; }
.smoke-menu-end > .smoke-menu-list { right: 0; }
.smoke-menu-list { display: flex; flex-direction: column; min-width: 12rem; padding: ${SPACING_XS} 0; background: ${COLOR_BG};
  border: 1px solid ${COLOR_BORDER}; border-radius: ${RADIUS_MD}; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); }
.smoke-menu-item { display: flex; justify-content: space-between; gap: 16px; padding: 4px 12px; border: 0; background: none;
  color: ${COLOR_FG}; font: inherit; font-size: ${FONT_SIZE_SM}; text-align: left; white-space: nowrap; cursor: pointer; }
.smoke-menu-item:hover:not(:disabled), .smoke-menu-item:focus-visible, .smoke-menu-item[aria-expanded="true"] {
  background: color-mix(in srgb, ${COLOR_ACCENT} 30%, transparent); outline: none; }
.smoke-menu-item:disabled { opacity: 0.45; cursor: default; }
.smoke-menu-shortcut { color: ${COLOR_FG_MUTED}; }
.smoke-menu-separator { height: 1px; margin: ${SPACING_XS} 0; background: ${COLOR_BORDER}; }
.smoke-menu-note { padding: 4px 12px; color: ${COLOR_FG_MUTED}; font-size: ${FONT_SIZE_SM}; }
.smoke-menu-anchor { position: relative; display: flex; flex-direction: column; }
.smoke-menu-sub { position: absolute; top: calc(-1 * ${SPACING_XS} - 1px); z-index: 101; }
.smoke-menu-start .smoke-menu-sub { left: 100%; }
.smoke-menu-end .smoke-menu-sub { right: 100%; }
`;
