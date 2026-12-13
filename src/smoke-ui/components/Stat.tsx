import type { Signal } from '../../signal';
import { Row } from './Row';
import { COLOR_FG_MUTED } from './tokens';

/**
 * A read-only label and value, like lil-gui's `.listen()`.
 *
 * From protolife's Stat, with crumbledeep's `color`; apparatus, ng, particles (Stats), voxel-crawler
 * (PerfLine) and voxel-editor (StatusBar) each built a readout too.
 */
export const Stat = <T extends string | number>({ label, value, color }: {
    label: string,
    value: Signal<T> | T,
    color?: string,
}) => (
    <Row label={label}>
        <span style={{ color: color ?? COLOR_FG_MUTED }}>{value}</span>
    </Row>
);
