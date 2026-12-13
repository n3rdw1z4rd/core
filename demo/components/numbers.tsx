import { scrubNumbers } from '../../src/smoke-ui/components';

// every number field on the page: scroll over one (once the pointer rests), or drag inside it
scrubNumbers();

const log = <div id="log" /> as HTMLElement;
let changes = 0;
const field = (label: string, attrs: Record<string, string>) => {
    const input = <input type="number" {...attrs} aria-label={label} /> as HTMLInputElement;
    input.addEventListener('change', () => { changes++; log.textContent = `${changes} changes; ${label} = ${input.value}`; });
    return <label>{label}{input}</label>;
};

document.getElementById('app')!.append(
    <p>Scroll over a field (once the pointer has rested on it; Shift: ×10), or drag inside it left and right. A click still lets you type.</p>,
    field('Width (1–256)', { min: '1', max: '256', step: '1', value: '32' }),
    field('Pixels per voxel (step 0.25)', { min: '0.01', step: '0.25', value: '1' }),
    field('Offset (no limits)', { step: '1', value: '0' }),
    field('Not scrubbed', { step: '1', value: '7', 'data-no-scrub': '' }),
    log,
);
