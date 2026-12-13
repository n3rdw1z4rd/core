import { Signal } from '../../signal';

/**
 * A `display` value that follows `condition`: smoke-ui has no conditional rendering, so a control
 * is shown or hidden by binding its style, e.g. `style={{ display: visibleWhen(advanced) }}`.
 *
 * From protolife's visibleWhen; voxel-editor and apparatus inline the same thing.
 */
export const visibleWhen = (condition: Signal<boolean>, display: string = 'block') =>
    Signal.computed(() => (condition.get() ? display : 'none'));
