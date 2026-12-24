import type { ScrollDevice } from './bindings';

/**
 * How scrolling is read: `'auto'` tells a mouse wheel from a trackpad by itself (see
 * {@link classifyWheel}), the others always take it as that device.
 *
 * @category Input
 */
export type WheelMode = 'auto' | ScrollDevice;

/** a pause this long between wheel events starts a new gesture, ms */
const GESTURE_GAP = 250;

/**
 * The parts of a WheelEvent that {@link classifyWheel} reads.
 *
 * @category Input
 */
export interface WheelSample {
    /** px, lines or pages, see `deltaMode` */
    deltaX: number,
    /** px, lines or pages, see `deltaMode` */
    deltaY: number,
    /** 0 pixels, 1 lines, 2 pages */
    deltaMode: number,
    /** the old non-standard wheelDeltaY (Chrome, Safari) */
    wheelDeltaY?: number,
}

/**
 * Whether a wheel event comes from a trackpad, from the event alone (browsers don't say). Chrome
 * and Safari report the old `wheelDeltaY` too: a trackpad's is exactly -3 × deltaY, a mouse
 * wheel's a multiple of 120 (one notch). Without it (Firefox), a mouse scrolls by lines and a
 * trackpad by pixels. A sideways delta is a trackpad (or a tilting wheel, rare).
 *
 * @category Input
 */
export function classifyWheel(e: WheelSample): boolean {
    if (e.deltaMode !== 0) return false; // lines or pages: a wheel
    if (e.wheelDeltaY !== undefined && e.wheelDeltaY !== 0) {
        if (e.wheelDeltaY === -3 * e.deltaY) return true;
        if (e.wheelDeltaY % 120 === 0) return false;
    }
    return e.deltaX !== 0 || !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 30;
}

/**
 * {@link classifyWheel} for a stream of events: the first event of a gesture decides it for the
 * rest, so one gesture never switches device halfway.
 *
 * @category Input
 */
export class WheelClassifier {
    private last = -Infinity;
    private trackpad = false;

    /** which device `e` came from, by `mode` */
    device(e: WheelSample & { timeStamp: number }, mode: WheelMode): ScrollDevice {
        if (mode !== 'auto') return mode;

        if (e.timeStamp - this.last > GESTURE_GAP) this.trackpad = classifyWheel(e);
        this.last = e.timeStamp;

        return this.trackpad ? 'trackpad' : 'mouse';
    }
}
