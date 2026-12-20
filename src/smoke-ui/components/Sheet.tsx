import { Signal } from "../../signal";
import { COLOR_BG, COLOR_BG_ELEVATED, COLOR_BORDER, COLOR_FG, COLOR_FG_MUTED, FONT_MONO, FONT_SIZE_MD } from "./tokens";
import { injectStyle } from "./style";

/**
 * A titled window over the page, everything else shaded and out of reach while it's open
 * (a modal `<dialog>`): open while `open` is true. The ×, Escape or a click on the shade closes it.
 */
export const Sheet = ({ title, open, children, width = "34rem" }: { title: string; open: Signal<boolean>; children?: any; width?: string }) => {
    injectStyle("smoke-sheet", SHEET_CSS);
    const close = <button type="button" className="smoke-sheet-close" aria-label="Close" title="Close (Esc)">×</button> as HTMLButtonElement;
    const dialog = (
        <dialog className="smoke-sheet" aria-label={title} style={{ width: `min(${width}, calc(100vw - 24px))` }}>
            <header className="smoke-sheet-title"><h2>{title}</h2>{close}</header>
            <div className="smoke-sheet-body">{children}</div>
        </dialog>
    ) as HTMLDialogElement;

    close.addEventListener("click", () => open.set(false));
    // (Escape closes it: the browser's own, kept in step)
    dialog.addEventListener("close", () => open.set(false));
    // a click on the shade around it
    dialog.addEventListener("pointerdown", (e) => {
        if (e.target !== dialog) return;
        const r = dialog.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) open.set(false);
    });

    open.subscribe((on) => {
        if (on && !dialog.open) {
            if (!dialog.isConnected) document.body.append(dialog);
            dialog.showModal();
        } else if (!on && dialog.open) dialog.close();
    });
    return dialog;
};

/** a button in an `ask()` dialog */
export interface DialogButton { label: string, value: string, primary?: boolean, danger?: boolean }

let showing: Promise<unknown> = Promise.resolve();

/**
 * Asks something in a small dialog in place of the browser's `confirm()`: resolves to the value of
 * the button pressed (Escape: the last button's, Cancel by custom). One at a time: a second waits
 * for the first.
 */
export function ask(title: string, text: string, buttons: DialogButton[]): Promise<string> {
    injectStyle("smoke-sheet", SHEET_CSS);
    const answer = showing.then(() => new Promise<string>((resolve) => {
        const row = <div className="smoke-ask-buttons" /> as HTMLElement;
        const dialog = (
            <dialog className="smoke-sheet smoke-ask" aria-label={title}>
                <header className="smoke-sheet-title"><h2>{title}</h2></header>
                <div className="smoke-sheet-body"><p className="smoke-ask-text">{text}</p>{row}</div>
            </dialog>
        ) as HTMLDialogElement;
        let value = buttons[buttons.length - 1]?.value ?? "";
        for (const b of buttons) {
            const button = <button type="button" className={`smoke-ask-button${b.primary ? " primary" : ""}${b.danger ? " danger" : ""}`}>{b.label}</button> as HTMLButtonElement;
            button.addEventListener("click", () => { value = b.value; dialog.close(); });
            row.append(button);
        }
        dialog.addEventListener("close", () => { dialog.remove(); resolve(value); });
        document.body.append(dialog);
        dialog.showModal();
        // (the primary button, or the safe last one, has the focus)
        ((row.querySelector(".primary:not(.danger)") ?? row.lastElementChild) as HTMLElement | null)?.focus();
    }));
    showing = answer.catch(() => undefined);
    return answer;
}

/** OK or Cancel: true for OK. `danger`: OK does something that can't be taken back (it isn't the default). */
export const confirmBox = (title: string, text: string, ok = "OK", cancel = "Cancel", danger = false): Promise<boolean> =>
    ask(title, text, [{ label: ok, value: "ok", primary: !danger, danger }, { label: cancel, value: "cancel" }]).then((v) => v === "ok");

/** A message, and OK. */
export const alertBox = (title: string, text: string, ok = "OK"): Promise<void> =>
    ask(title, text, [{ label: ok, value: "ok", primary: true }]).then(() => undefined);

/** a field in a `promptBox()` */
export interface PromptField {
    /** its key in the result */
    name: string;
    label: string;
    /** default `text` */
    type?: "text" | "password" | "number" | "checkbox" | "select";
    /** what it starts with: a string, a number, or (for a checkbox) a boolean */
    value?: string | number | boolean;
    /** a select's choices */
    options?: { value: string; label: string }[];
    placeholder?: string;
    /** OK does nothing while it's empty */
    required?: boolean;
    /** a number field's limits */
    min?: number;
    max?: number;
    step?: number;
}

/** What `promptBox()` resolves to: each field's value by name (numbers as numbers, checkboxes as booleans). */
export type PromptValues = Record<string, string | number | boolean>;

/**
 * Asks for some values in a small dialog in place of the browser's `prompt()`: resolves to the
 * fields' values when OK is pressed (or Enter), or `null` on Cancel or Escape. The first field has
 * the focus; `required` fields must be filled in first. `danger`: OK does something that can't be
 * taken back. One dialog at a time, like `ask()`.
 *
 * After `ask(title, { message, fields, confirm, danger })` in crumbledeep's and voxel-crawler's admin
 * panel (`panel/web/src/ui.tsx`) and crumbledeep's `PromptModal`.
 */
export function promptBox(title: string, { message, fields = [], ok = "OK", cancel = "Cancel", danger = false }: {
    message?: string;
    fields?: PromptField[];
    ok?: string;
    cancel?: string;
    danger?: boolean;
} = {}): Promise<PromptValues | null> {
    injectStyle("smoke-sheet", SHEET_CSS);
    const answer = showing.then(() => new Promise<PromptValues | null>((resolve) => {
        const inputs: [PromptField, HTMLInputElement | HTMLSelectElement][] = [];
        const rows = fields.map((f) => {
            if (f.type === "checkbox") {
                const input = <input type="checkbox" name={f.name} /> as HTMLInputElement;
                input.checked = f.value === true;
                inputs.push([f, input]);
                return <label className="smoke-prompt-check">{input}{f.label}</label>;
            }
            const input = (f.type === "select"
                ? <select name={f.name}>{(f.options ?? []).map((o) => <option value={o.value}>{o.label}</option>)}</select>
                : <input type={f.type ?? "text"} name={f.name} placeholder={f.placeholder ?? ""} autocomplete="off" />
            ) as HTMLInputElement | HTMLSelectElement;
            if (f.value !== undefined && typeof f.value !== "boolean") input.value = String(f.value);
            if (f.required) input.required = true;
            if (input instanceof HTMLInputElement && f.type === "number") {
                if (f.min !== undefined) input.min = String(f.min);
                if (f.max !== undefined) input.max = String(f.max);
                if (f.step !== undefined) input.step = String(f.step);
            }
            inputs.push([f, input]);
            return <label className="smoke-prompt-field"><span>{f.label}</span>{input}</label>;
        });

        const cancelButton = <button type="button" className="smoke-ask-button">{cancel}</button> as HTMLButtonElement;
        const okButton = <button type="submit" className={`smoke-ask-button ${danger ? "danger" : "primary"}`}>{ok}</button> as HTMLButtonElement;
        const form = (
            <form className="smoke-prompt" method="dialog">
                {message ? <p className="smoke-ask-text">{message}</p> : ""}
                {rows}
                <div className="smoke-ask-buttons">{cancelButton}{okButton}</div>
            </form>
        ) as HTMLFormElement;
        const dialog = (
            <dialog className="smoke-sheet smoke-ask" aria-label={title}>
                <header className="smoke-sheet-title"><h2>{title}</h2></header>
                <div className="smoke-sheet-body">{form}</div>
            </dialog>
        ) as HTMLDialogElement;

        let result: PromptValues | null = null;
        cancelButton.addEventListener("click", () => dialog.close());
        form.addEventListener("submit", (e) => {
            e.preventDefault();
            if (!form.reportValidity()) return;
            result = {};
            for (const [f, input] of inputs) {
                result[f.name] = input instanceof HTMLInputElement && input.type === "checkbox" ? input.checked
                    : f.type === "number" ? Number(input.value)
                    : input.value;
            }
            dialog.close();
        });
        dialog.addEventListener("close", () => { dialog.remove(); resolve(result); });
        document.body.append(dialog);
        dialog.showModal();
        ((form.querySelector("input, select") ?? okButton) as HTMLElement).focus();
    }));
    showing = answer.catch(() => undefined);
    return answer;
}

/** the open busyBox dialog, and the messages of the calls showing it (the newest is shown) */
let busy: { dialog: HTMLDialogElement, text: HTMLElement, calls: { message: string | Signal<string> }[], unsubscribe?: () => void } | null = null;

const showBusy = (): void => {
    if (!busy) return;
    busy.unsubscribe?.();
    const message = busy.calls[busy.calls.length - 1].message;
    const text = busy.text;
    if (typeof message === "string") {
        text.textContent = message;
        busy.unsubscribe = undefined;
    } else {
        text.textContent = message.get();
        busy.unsubscribe = message.subscribe((m) => { text.textContent = m; });
    }
};

/**
 * Shows a modal "working" dialog with `message` (a string, or a Signal to update it as the work
 * goes on) while `work` runs, and resolves or rejects as it does. The page behind can't be used
 * and Escape doesn't close it. The dialog is painted before `work` starts, so it shows even when
 * the work blocks the page (parsing a big file). Calls made while one is open share its dialog,
 * which shows the newest message; `ask()` and the others open on top of it.
 *
 * ```ts
 * const model = await busyBox(`Loading ${file.name}…`, () => load(file));
 * ```
 */
export async function busyBox<T>(message: string | Signal<string>, work: () => Promise<T> | T): Promise<T> {
    injectStyle("smoke-sheet", SHEET_CSS);
    const call = { message };
    if (!busy) {
        const text = <p className="smoke-busy-text" /> as HTMLElement;
        const dialog = (
            <dialog className="smoke-sheet smoke-busy" aria-busy="true">
                <div className="smoke-busy-body"><span className="smoke-busy-spinner" aria-hidden="true" />{text}</div>
            </dialog>
        ) as HTMLDialogElement;
        // (not closed by Escape: it closes when the work is done)
        dialog.addEventListener("cancel", (e) => e.preventDefault());
        document.body.append(dialog);
        dialog.showModal();
        busy = { dialog, text, calls: [] };
    }
    busy.calls.push(call);
    showBusy();
    try {
        // two frames: the dialog is on screen before the work can block the page
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return await work();
    } finally {
        if (busy) {
            busy.calls = busy.calls.filter((c) => c !== call);
            if (busy.calls.length) showBusy();
            else {
                busy.unsubscribe?.();
                busy.dialog.close();
                busy.dialog.remove();
                busy = null;
            }
        }
    }
}

const SHEET_CSS = `
.smoke-sheet { padding: 0; max-height: min(44rem, calc(100vh - 24px)); color: ${COLOR_FG}; background: ${COLOR_BG};
  border: 1px solid ${COLOR_BORDER}; border-radius: 8px; box-shadow: 0 12px 40px rgba(0, 0, 0, .55); font-family: ${FONT_MONO}; font-size: ${FONT_SIZE_MD}; }
.smoke-sheet[open] { display: flex; flex-direction: column; }
.smoke-sheet::backdrop { background: rgba(0, 0, 0, .45); }
.smoke-sheet-title { flex: none; display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 14px; background: ${COLOR_BG_ELEVATED}; border-bottom: 1px solid ${COLOR_BORDER}; }
.smoke-sheet-title h2 { flex: 1; margin: 0; font-size: ${FONT_SIZE_MD}; font-weight: bold; letter-spacing: .03em; }
.smoke-sheet-close { width: 26px; height: 26px; padding: 0; border: 1px solid transparent; border-radius: 4px; background: none; color: ${COLOR_FG_MUTED};
  font: inherit; font-size: 18px; line-height: 1; cursor: pointer; }
.smoke-sheet-close:hover { color: ${COLOR_FG}; border-color: ${COLOR_BORDER}; }
.smoke-sheet-body { flex: 1; min-height: 0; overflow: auto; padding: 12px 14px 14px; }
.smoke-ask { width: min(26rem, calc(100vw - 24px)); }
.smoke-ask-text { margin: 0 0 14px; line-height: 1.5; white-space: pre-line; }
.smoke-ask-buttons { display: flex; justify-content: flex-end; gap: 6px; }
.smoke-ask-button { font: inherit; color: inherit; background: ${COLOR_BG_ELEVATED}; border: 1px solid ${COLOR_BORDER}; border-radius: 4px; padding: 5px 12px; cursor: pointer; }
.smoke-ask-button.primary { background: var(--smoke-accent); border-color: var(--smoke-accent); color: #fff; }
.smoke-ask-button.danger { background: var(--smoke-danger); border-color: var(--smoke-danger); color: #fff; }
.smoke-prompt-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
.smoke-prompt-field > span { color: ${COLOR_FG_MUTED}; }
.smoke-prompt-field input, .smoke-prompt-field select { font: inherit; color: inherit; background: ${COLOR_BG_ELEVATED};
  border: 1px solid ${COLOR_BORDER}; border-radius: 4px; padding: 5px 8px; }
.smoke-prompt-field input:focus, .smoke-prompt-field select:focus { outline: 2px solid var(--smoke-accent); outline-offset: -1px; }
.smoke-prompt-check { display: flex; align-items: center; gap: 6px; margin-bottom: 10px; }
.smoke-prompt .smoke-ask-buttons { margin-top: 14px; }
.smoke-busy { width: fit-content; min-width: min(16rem, calc(100vw - 24px)); max-width: min(30rem, calc(100vw - 24px)); }
.smoke-busy-body { display: flex; align-items: center; gap: 12px; padding: 16px 18px; }
.smoke-busy-text { margin: 0; line-height: 1.4; overflow-wrap: anywhere; }
.smoke-busy-spinner { flex: none; width: 18px; height: 18px; border-radius: 50%; border: 2px solid ${COLOR_BORDER};
  border-top-color: var(--smoke-accent); animation: smoke-busy-spin .8s linear infinite; }
@keyframes smoke-busy-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .smoke-busy-spinner { animation-duration: 2.4s; } }
`;
