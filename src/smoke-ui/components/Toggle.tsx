import { Signal } from '../../signal';
import { Row } from './Row';
import { COLOR_ACCENT, COLOR_BORDER, COLOR_FG } from './tokens';

/**
 * An on/off switch bound to a boolean Signal (`role="switch"`).
 *
 * After protolife's Toggle and voxel-crawler's OnOff; a switch look, where Checkbox is a plain
 * checkbox.
 */
export const Toggle = ({ label, signal }: { label: string, signal: Signal<boolean> }) => (
    <Row label={label}>
        <button
            type="button"
            role="switch"
            aria-checked={Signal.computed(() => String(signal.get()))}
            aria-label={label}
            onClick={() => signal.set(!signal.get())}
            style={{
                position: 'relative',
                width: '2.2em',
                height: '1.2em',
                padding: '0',
                border: `1px solid ${COLOR_BORDER}`,
                borderRadius: '0.6em',
                cursor: 'pointer',
                background: Signal.computed(() => (signal.get() ? COLOR_ACCENT : 'transparent')),
            }}
        >
            <span style={{
                position: 'absolute',
                top: '50%',
                left: Signal.computed(() => (signal.get() ? 'calc(100% - 1em)' : '0.15em')),
                width: '0.85em',
                height: '0.85em',
                borderRadius: '50%',
                background: COLOR_FG,
                transform: 'translateY(-50%)',
                transition: 'left 0.1s',
            }} />
        </button>
    </Row>
);
