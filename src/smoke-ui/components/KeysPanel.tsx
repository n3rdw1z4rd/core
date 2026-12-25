import type { Keymap } from '../../input/keymap';
import { onCleanup } from '../cleanup';
import { injectStyle } from './style';
import { COLOR_ACCENT, COLOR_BORDER, COLOR_FG_MUTED, COLOR_WARN, FONT_SIZE_SM, SPACING_MD, SPACING_SM, SPACING_XS } from './tokens';

const CSS = `
.smoke-keys { display: flex; flex-direction: column; gap: ${SPACING_MD}; }
.smoke-keys input[type=search] { font: inherit; width: 100%; box-sizing: border-box; padding: ${SPACING_XS} ${SPACING_SM}; }
.smoke-keys h3 { margin: 0 0 ${SPACING_XS}; font-size: ${FONT_SIZE_SM}; font-weight: 600; color: ${COLOR_FG_MUTED}; text-transform: uppercase; letter-spacing: 0.04em; }
.smoke-keys table { width: 100%; border-collapse: collapse; }
.smoke-keys td { padding: ${SPACING_XS} ${SPACING_SM} ${SPACING_XS} 0; vertical-align: top; border-bottom: 1px solid ${COLOR_BORDER}; }
.smoke-keys tr:last-child td { border-bottom: none; }
.smoke-keys td:last-child { padding-right: 0; }
.smoke-keys-how { display: flex; flex-wrap: wrap; gap: ${SPACING_XS}; align-items: center; justify-content: flex-end; }
.smoke-keys-key { font: inherit; padding: 0 ${SPACING_XS}; border: 1px solid ${COLOR_BORDER}; border-radius: 3px; background: none; color: inherit; cursor: pointer; white-space: nowrap; }
.smoke-keys-key:hover { border-color: ${COLOR_ACCENT}; }
.smoke-keys-key[data-waiting] { border-color: ${COLOR_ACCENT}; color: ${COLOR_ACCENT}; }
.smoke-keys-key[data-clash] { border-color: ${COLOR_WARN}; }
.smoke-keys-small { font: inherit; padding: 0 ${SPACING_XS}; border: none; background: none; color: ${COLOR_FG_MUTED}; cursor: pointer; }
.smoke-keys-small:hover { color: inherit; }
.smoke-keys-clash { font-size: ${FONT_SIZE_SM}; color: ${COLOR_WARN}; }
.smoke-keys-note { margin: 0; font-size: ${FONT_SIZE_SM}; color: ${COLOR_FG_MUTED}; }
.smoke-keys-foot { display: flex; justify-content: flex-end; }
`;

/**
 * Whether a search finds a command: by its keys (`k` finds K and Ctrl+K, not Back view) or the
 * start of a word of its name; a longer search anywhere in either.
 */
function matches(q: string, label: string, keys: string[]): boolean {
    const keyName = (k: string) => k.toLowerCase().replace(/^.*\+/, '').replace(/^[⌃⌥⇧⌘]+/, '');
    if (keys.some((k) => keyName(k) === q || k.toLowerCase() === q)) return true;
    if (q.length <= 2) return label.toLowerCase().split(/[^a-z0-9]+/).some((w) => w.startsWith(q));
    return label.toLowerCase().includes(q) || keys.some((k) => k.toLowerCase().includes(q));
}

/**
 * Props for {@link KeysPanel}.
 *
 * @category UI
 */
export interface KeysPanelProps {
    /** the keys to list and change */
    keymap: Keymap,
}

/**
 * An app's keyboard shortcuts, for a Settings or Preferences window: each command under its
 * heading with its keys. Click a key to change it (press the new one; Esc cancels), + to add
 * one, × to take one away, ↺ to put a command's keys back. A key that another command also uses
 * is marked, and says which. A search box narrows the list by name or key.
 *
 * @category UI
 */
export const KeysPanel = ({ keymap }: KeysPanelProps) => {
    injectStyle('smoke-keys', CSS);
    const search = <input type="search" placeholder="Find a command or a key" aria-label="Find a command or a key" /> as HTMLInputElement;
    const list = <div /> as HTMLElement;
    /** the key waiting for a press: [command id, index] */
    let waiting: [string, number] | null = null;

    const change = async (id: string, index?: number) => {
        if (waiting) keymap.manager.cancelCapture();
        waiting = [id, index ?? keymap.bindings(id).length];
        render();
        try {
            await keymap.capture(id, index);
        } finally {
            waiting = null;
            render();
        }
    };

    const render = () => {
        const q = search.value.trim().toLowerCase();
        const sections: Node[] = [];
        for (const group of keymap.groups) {
            const rows: Node[] = [];
            for (const c of keymap.commands.filter((x) => x.group === group)) {
                const bindings = keymap.bindings(c.id);
                const labels = bindings.map((b) => keymap.bindingLabel(b));
                if (q && !matches(q, c.label, labels)) continue;

                const how: Node[] = [];
                const clashes: string[] = [];
                bindings.forEach((b, i) => {
                    const others = keymap.conflicts(c.id, b);
                    const isWaiting = waiting?.[0] === c.id && waiting[1] === i;
                    const chip = <button type="button" className="smoke-keys-key" title={others.length ? `Also ${others.map((o) => o.label).join(', ')}` : 'Change: press the new key'}>{isWaiting ? 'Press a key…' : labels[i]}</button> as HTMLButtonElement;
                    if (isWaiting) chip.dataset.waiting = '';
                    if (others.length) { chip.dataset.clash = ''; clashes.push(...others.map((o) => `${labels[i]} also ${o.label}${o.group !== c.group ? ` (${o.group})` : ''}`)); }
                    chip.addEventListener('click', () => change(c.id, i));
                    const remove = <button type="button" className="smoke-keys-small" aria-label={`Take ${labels[i]} away from ${c.label}`} title="Take this key away">×</button> as HTMLButtonElement;
                    remove.addEventListener('click', () => keymap.remove(c.id, i));
                    how.push(chip, remove);
                });
                const adding = waiting?.[0] === c.id && waiting[1] >= bindings.length;
                const add = <button type="button" className={adding ? 'smoke-keys-key' : 'smoke-keys-small'} aria-label={`Add a key to ${c.label}`} title="Add a key">{adding ? 'Press a key…' : '+'}</button> as HTMLButtonElement;
                if (adding) add.dataset.waiting = '';
                add.addEventListener('click', () => change(c.id));
                how.push(add);
                if (keymap.isChanged(c.id)) {
                    const reset = <button type="button" className="smoke-keys-small" aria-label={`Put back the keys of ${c.label}`} title="Put back its keys">↺</button> as HTMLButtonElement;
                    reset.addEventListener('click', () => keymap.reset(c.id));
                    how.push(reset);
                }
                rows.push(
                    <tr data-command={c.id}>
                        <td>{c.label}{clashes.length ? [<br />, <span className="smoke-keys-clash">{clashes.join('; ')}</span>] : []}</td>
                        <td><span className="smoke-keys-how">{how}</span></td>
                    </tr>,
                );
            }
            if (rows.length) sections.push(<section><h3>{group}</h3><table aria-label={group}>{rows}</table></section>);
        }
        list.replaceChildren(...(sections.length ? sections : [<p className="smoke-keys-note">Nothing matches.</p>]));
    };

    search.addEventListener('input', render);
    const off = keymap.changed.subscribe(() => render());
    render();

    const resetAll = <button type="button" title="Puts every command's keys back as they started">Reset keys</button> as HTMLButtonElement;
    resetAll.addEventListener('click', () => keymap.reset());
    const root = (
        <div className="smoke-keys">
            {search}
            <p className="smoke-keys-note">Click a key to change it, then press the new one (Esc cancels).</p>
            {list}
            <div className="smoke-keys-foot">{resetAll}</div>
        </div>
    ) as HTMLElement;
    onCleanup(root, off);
    return root;
};
