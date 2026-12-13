import { COLOR_FG_MUTED, SPACING_SM } from './tokens';
import { ensureTheme } from './theme';

/**
 * A titled group of controls that folds up (a `<details>`), for use inside a Panel, like a
 * lil-gui folder.
 *
 * From protolife's Section, made collapsible.
 */
export const Section = ({ title, open = true, children }: { title: string, open?: boolean, children?: any }) => {
    ensureTheme();

    const details = (
        <details style={{ marginBottom: SPACING_SM }}>
            <summary style={{ cursor: 'pointer', color: COLOR_FG_MUTED, marginBottom: SPACING_SM }}>{title}</summary>
            {children}
        </details>
    ) as HTMLDetailsElement;

    details.open = open;

    return details;
};
