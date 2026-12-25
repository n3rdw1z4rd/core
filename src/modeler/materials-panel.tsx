import {
    DoubleSide, FrontSide, MeshStandardMaterial, NoColorSpace, RepeatWrapping, SRGBColorSpace, TextureLoader,
    type Material, type Mesh, type Texture,
} from 'three';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import type { Command } from '../editor/history';
import { pickFiles } from '../smoke-ui/components/files';
import type { EditMode } from './edit-mode';
import type { EditMesh } from './mesh';
import { materialsOf, texturesOf } from './model';

/** What the material panel needs from the modeler. @category Modeler */
export interface MaterialPanelHost {
    readonly editMode: EditMode;
    /** every material of the model showing, for a slot to use */
    materials(): Material[];
    /** a new material, named so no other material of the model has its name */
    newMaterial(): Material;
    /** a material or a mesh's slots changed: `rebuild` false while the panel itself is changing it */
    changed(rebuild: boolean): void;
    say(text: string): void;
    fail(e: unknown): void;
}

/** The textures the panel offers, by what they're for. */
const MAPS: { key: string; label: string; color: boolean }[] = [
    { key: 'map', label: 'Base color', color: true },
    { key: 'normalMap', label: 'Normal', color: false },
    { key: 'roughnessMap', label: 'Roughness', color: false },
    { key: 'metalnessMap', label: 'Metalness', color: false },
    { key: 'aoMap', label: 'Occlusion', color: false },
    { key: 'emissiveMap', label: 'Emission', color: true },
];
/** image files a texture can be loaded from */
export const TEXTURE_FILES = ['.png', '.jpg', '.jpeg', '.webp', '.tga'];

type Values = Record<string, unknown>;
const hexOf = (c: { getHex(): number } | undefined) => (c ? `#${c.getHex().toString(16).padStart(6, '0')}` : '#000000');

/**
 * A change to some of a material's properties, as one undo step. Changes to the same properties
 * of the same material that follow quickly (dragging a slider) fold into one.
 */
class PropertyChange implements Command {
    constructor(
        readonly label: string,
        readonly material: Material,
        readonly before: Values,
        public after: Values,
        private readonly done: () => void,
    ) {}
    apply(): void { setValues(this.material, this.after); this.done(); }
    revert(): void { setValues(this.material, this.before); this.done(); }
    merge(next: Command): boolean {
        if (!(next instanceof PropertyChange) || next.material !== this.material || next.label !== this.label) return false;
        this.after = next.after;
        return true;
    }
}

function getValues(m: Material, keys: string[]): Values {
    const r = m as unknown as Values;
    const out: Values = {};
    for (const k of keys) {
        const v = r[k] as { isColor?: boolean; getHex?: () => number } | unknown;
        out[k] = (v as { isColor?: boolean })?.isColor ? (v as { getHex(): number }).getHex() : v;
    }
    return out;
}

function setValues(m: Material, values: Values): void {
    const r = m as unknown as Record<string, unknown>;
    let shader = false;
    for (const [k, v] of Object.entries(values)) {
        const cur = r[k] as { isColor?: boolean; setHex?: (n: number) => void } | unknown;
        if ((cur as { isColor?: boolean })?.isColor && typeof v === 'number') (cur as { setHex(n: number): void }).setHex(v);
        else {
            // what changes the shader: a texture coming or going, both sides, the alpha test, transparency
            if (cur !== v && (k.endsWith('Map') || k === 'map' || k === 'side' || k === 'alphaTest' || k === 'transparent')) shader = true;
            r[k] = v;
        }
    }
    if (shader) m.needsUpdate = true;
}

/** Loads an image file as a texture for a material, with the colour space its use needs. */
export async function loadTexture(file: File, color: boolean, like?: Texture): Promise<Texture> {
    const url = URL.createObjectURL(file);
    try {
        const tex: Texture = file.name.toLowerCase().endsWith('.tga') ? await new TGALoader().loadAsync(url) : await new TextureLoader().loadAsync(url);
        tex.name = file.name;
        tex.colorSpace = color ? SRGBColorSpace : NoColorSpace;
        tex.wrapS = tex.wrapT = RepeatWrapping;
        // as the model's other textures are (glTF's are read without flipping, others with)
        if (like) tex.flipY = like.flipY;
        tex.needsUpdate = true;
        return tex;
    } finally {
        URL.revokeObjectURL(url);
    }
}

/** A mesh's material slots: its material, or its list of them. */
export const slotsOf = (mesh: Mesh): Material[] => materialsOf(mesh);
const setSlots = (mesh: Mesh, list: Material[]) => { mesh.material = list.length === 1 ? list[0] : [...list]; };

/**
 * The material panel: a mesh's material slots (a material per face, in edit mode) and the
 * material of the slot picked, to change, with its textures. Every change is a step of undo.
 *
 * @category Modeler
 */
export function materialPanel(host: MaterialPanelHost) {
    const picked = new WeakMap<Mesh, number>();
    let quiet = false;
    const history = () => host.editMode.history;
    const push = (c: Command) => {
        quiet = true;
        try { history().push(c); } finally { quiet = false; }
    };
    const done = () => host.changed(!quiet);
    const slotOf = (mesh: Mesh) => Math.min(picked.get(mesh) ?? 0, slotsOf(mesh).length - 1);
    /** changes the slots of a mesh, and its faces' materials with them (one step of undo) */
    const changeSlots = (mesh: Mesh, label: string, next: Material[], faces?: (edit: EditMesh) => void) => {
        const before = slotsOf(mesh);
        const also = { apply: () => { setSlots(mesh, next); host.changed(true); }, revert: () => { setSlots(mesh, before); host.changed(true); } };
        // more than one material: the geometry needs its material groups
        host.editMode.modifyMeshes([mesh], label, (e) => { faces?.(e); e.grouped = true; return true; }, also);
    };

    /** Adds a slot with a new material (Blender's +). */
    const addSlot = (mesh: Mesh) => {
        const list = slotsOf(mesh);
        changeSlots(mesh, 'Add material slot', [...list, host.newMaterial()]);
        picked.set(mesh, list.length);
    };
    /** Removes the slot picked; its faces go to the slot before it. */
    const removeSlot = (mesh: Mesh) => {
        const list = slotsOf(mesh);
        if (list.length < 2) return host.say('A mesh keeps one material slot at least');
        const i = slotOf(mesh);
        const move = (m: number) => (m === i ? Math.max(0, i - 1) : m > i ? m - 1 : m);
        changeSlots(mesh, 'Remove material slot', list.filter((_, k) => k !== i), (e) => {
            for (let f = 0; f < e.faceMaterial.length; f++) e.faceMaterial[f] = move(e.faceMaterial[f]);
            for (const d of e.degenerate) d.material = move(d.material);
        });
        picked.set(mesh, Math.max(0, i - 1));
    };
    /** Puts another material in the slot picked (the faces keep their slot). */
    const useMaterial = (mesh: Mesh, material: Material, label = `Use ${material.name || 'material'}`) => {
        const before = slotsOf(mesh);
        const i = slotOf(mesh);
        if (before[i] === material) return;
        const next = before.map((m, k) => (k === i ? material : m));
        history().push({
            label,
            apply: () => { setSlots(mesh, next); host.changed(true); },
            revert: () => { setSlots(mesh, before); host.changed(true); },
        });
    };
    /** In edit mode: gives the selected faces the slot picked. */
    const assign = (mesh: Mesh) => {
        const i = slotOf(mesh);
        const changed = host.editMode.modify(`Assign ${slotsOf(mesh)[i]?.name || 'material'}`, (e) => {
            let any = false;
            for (const f of e.selectedFaces) if (e.faceMaterial[f] !== i) { e.faceMaterial[f] = i; any = true; }
            if (any) e.grouped = true;
            return any;
        });
        if (!changed) host.say(host.editMode.edit?.selectedFaces.size ? 'Those faces have that material already' : 'Select faces to give them the material');
    };
    /** In edit mode: selects (or deselects) the faces of the slot picked. */
    const selectSlot = (mesh: Mesh, on: boolean) => {
        const i = slotOf(mesh);
        host.editMode.change(on ? 'Select by material' : 'Deselect by material', (e) => {
            const mode = e.mode;
            const faces: number[] = [];
            for (let f = 0; f < e.faceMaterial.length; f++) if (e.faceMaterial[f] === i) faces.push(f);
            e.select(faces, on, 'face');
            e.setMode(mode);
        });
    };

    /* ── the panel ─────────────────────────────────────────────── */

    const button = (label: string, title: string, fn: () => unknown, disabled = false) => {
        const b = <button type="button" className="modeler-button" title={title}>{label}</button> as HTMLButtonElement;
        b.disabled = disabled;
        b.addEventListener('click', () => { try { const r = fn(); if (r instanceof Promise) r.catch(host.fail); } catch (e) { host.fail(e); } });
        return b;
    };
    const field = (label: string, input: HTMLElement, title = '') => (
        <label className="modeler-field" title={title}><span>{label}</span>{input}</label>
    ) as HTMLElement;
    /** a property's input: each change is a step of undo, a quick run of them one step */
    const change = (m: Material, label: string, values: Values) => push(new PropertyChange(label, m, getValues(m, Object.keys(values)), values, done));

    const slider = (m: Material, key: string, label: string, min = 0, max = 1, step = 0.01) => {
        const r = m as unknown as Record<string, number>;
        const range = <input type="range" min={String(min)} max={String(max)} step={String(step)} /> as HTMLInputElement;
        const num = <input type="number" className="modeler-number" min={String(min)} max={String(max)} step={String(step)} /> as HTMLInputElement;
        range.value = num.value = String(+r[key].toFixed(3));
        const set = (v: number) => {
            if (!Number.isFinite(v)) return;
            v = Math.min(max, Math.max(min, v));
            change(m, label, { [key]: v });
            range.value = num.value = String(+v.toFixed(3));
        };
        range.addEventListener('input', () => set(+range.value));
        num.addEventListener('change', () => set(+num.value));
        return field(label, <span className="modeler-slider">{range}{num}</span> as HTMLElement);
    };
    const colorField = (m: Material, key: string, label: string, swatch?: HTMLElement) => {
        const input = <input type="color" /> as HTMLInputElement;
        input.value = hexOf((m as unknown as Record<string, { getHex(): number }>)[key]);
        input.addEventListener('input', () => {
            change(m, label, { [key]: parseInt(input.value.slice(1), 16) });
            if (swatch) swatch.style.background = input.value;
        });
        return field(label, input);
    };

    const textureRow = (m: Material, { key, label, color }: (typeof MAPS)[number]) => {
        const r = m as unknown as Record<string, Texture | null>;
        const tex = r[key];
        const name = <span className="modeler-texture-name" title={tex?.name ?? ''}>{tex ? (tex.name || '(unnamed)').replace(/^.*\//, '') : 'none'}</span> as HTMLElement;
        const like = host.materials().flatMap((x) => texturesOf(x).map(([, t]) => t))[0];
        const load = button('Load…', `An image for ${label.toLowerCase()} (${TEXTURE_FILES.join(', ')})`, async () => {
            const [file] = await pickFiles({ accept: TEXTURE_FILES, multiple: false });
            if (!file) return;
            const t = await loadTexture(file, color, like);
            change(m, `${label} texture`, { [key]: t });
            host.changed(true);
        });
        const clear = button('×', `No ${label.toLowerCase()} texture`, () => { change(m, `${label} texture`, { [key]: null }); host.changed(true); }, !tex);
        clear.classList.add('modeler-texture-clear');
        return <div className="modeler-texture"><span className="modeler-texture-label">{label}</span>{name}{load}{clear}</div> as HTMLElement;
    };

    /** the editor for a material: its colours, surface and textures */
    const editor = (m: Material, swatch: HTMLElement) => {
        const has = (k: string) => k in m;
        const s = m as MeshStandardMaterial;
        const name = <input type="text" className="modeler-text" spellcheck={false} /> as HTMLInputElement;
        name.value = m.name;
        name.addEventListener('change', () => { change(m, 'Rename material', { name: name.value.trim() || m.name }); host.changed(true); });
        const both = <input type="checkbox" /> as HTMLInputElement;
        both.checked = m.side === DoubleSide;
        both.addEventListener('change', () => change(m, 'Both sides', { side: both.checked ? DoubleSide : FrontSide }));
        const opacity = <input type="range" min="0" max="1" step="0.01" /> as HTMLInputElement;
        const opacityNum = <input type="number" className="modeler-number" min="0" max="1" step="0.01" /> as HTMLInputElement;
        opacity.value = opacityNum.value = String(+m.opacity.toFixed(3));
        const setOpacity = (v: number) => {
            if (!Number.isFinite(v)) return;
            v = Math.min(1, Math.max(0, v));
            // see-through below 1
            change(m, 'Opacity', { opacity: v, transparent: v < 1 });
            opacity.value = opacityNum.value = String(+v.toFixed(3));
        };
        opacity.addEventListener('input', () => setOpacity(+opacity.value));
        opacityNum.addEventListener('change', () => setOpacity(+opacityNum.value));
        const clip = <input type="number" className="modeler-number" min="0" max="1" step="0.05" /> as HTMLInputElement;
        clip.value = String(m.alphaTest);
        clip.addEventListener('change', () => { const v = Math.min(1, Math.max(0, +clip.value || 0)); change(m, 'Alpha clip', { alphaTest: v }); clip.value = String(v); });
        return (
            <div className="modeler-material-editor">
                {field('Name', name)}
                {has('color') ? colorField(m, 'color', 'Color', swatch) : []}
                {has('metalness') ? slider(m, 'metalness', 'Metalness') : []}
                {has('roughness') ? slider(m, 'roughness', 'Roughness') : []}
                {has('emissive') ? colorField(m, 'emissive', 'Emission') : []}
                {has('emissiveIntensity') ? slider(m, 'emissiveIntensity', 'Strength', 0, 10, 0.1) : []}
                {field('Opacity', <span className="modeler-slider">{opacity}{opacityNum}</span> as HTMLElement)}
                {field('Alpha clip', clip, 'Pixels less opaque than this aren\'t drawn (0: off), for leaves and fences')}
                <label className="modeler-check">{both}<span>Both sides</span></label>
                <div className="modeler-textures">
                    <div className="modeler-muted modeler-small">Textures</div>
                    {MAPS.filter((x) => has(x.key)).map((x) => textureRow(m, x))}
                </div>
                {s.isMeshStandardMaterial ? [] : <p className="modeler-muted modeler-small">{`A ${m.type.replace(/Material$/, '')} material: it has fewer settings than a PBR one.`}</p>}
            </div>
        ) as HTMLElement;
    };

    /** The Material section for a mesh: its slots, and the material of the one picked. */
    const section = (mesh: Mesh): HTMLElement => {
        const list = slotsOf(mesh);
        const i = slotOf(mesh);
        const edit = host.editMode.mesh.get() === mesh ? host.editMode.edit : null;
        const counts = new Map<number, number>();
        if (edit) for (const f of edit.faceMaterial) counts.set(f, (counts.get(f) ?? 0) + 1);
        const slots = (
            <div className="modeler-slots" role="listbox" aria-label="Material slots">
                {list.map((m, k) => {
                    const s = m as MeshStandardMaterial;
                    const row = (
                        <div className="modeler-slot" role="option" aria-selected={String(k === i)} tabIndex={0} data-slot={String(k)}>
                            <span className="modeler-swatch" style={{ background: s.color ? `#${s.color.getHexString()}` : 'transparent' }} />
                            <span className="modeler-slot-name">{m.name || '(unnamed)'}</span>
                            <span className="modeler-muted modeler-small">{edit ? `${(counts.get(k) ?? 0).toLocaleString('en')} faces` : ''}</span>
                        </div>
                    ) as HTMLElement;
                    const pick = () => { picked.set(mesh, k); host.changed(true); };
                    row.addEventListener('click', pick);
                    row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
                    return row;
                })}
            </div>
        ) as HTMLElement;
        const current = list[i];
        const swatch = slots.querySelector<HTMLElement>(`[data-slot="${i}"] .modeler-swatch`)!;
        // the material in the slot: another of the model's, a new one, or a copy of this one
        const others = host.materials();
        const choose = <select className="smoke-select" aria-label="The material in this slot" title="Put another material of the model in this slot" /> as HTMLSelectElement;
        others.forEach((m, k) => choose.append(<option value={String(k)}>{m.name || '(unnamed)'}</option> as HTMLOptionElement));
        choose.append(<option value="new">New material</option> as HTMLOptionElement, <option value="copy">A copy of this one</option> as HTMLOptionElement);
        choose.value = String(others.indexOf(current));
        choose.addEventListener('change', () => {
            if (choose.value === 'new') useMaterial(mesh, host.newMaterial(), 'New material');
            else if (choose.value === 'copy') {
                const copy = current.clone();
                copy.name = `${current.name || 'Material'} copy`;
                useMaterial(mesh, copy, 'Copy material');
            } else useMaterial(mesh, others[+choose.value]);
        });
        return (
            <section className="modeler-section modeler-materials">
                <h3>Material</h3>
                {slots}
                <div className="modeler-slot-actions">
                    {button('+', 'Adds a slot, with a new material', () => addSlot(mesh))}
                    {button('−', 'Removes the slot picked; its faces take the slot before it', () => removeSlot(mesh), list.length < 2)}
                    {choose}
                </div>
                {edit ? (
                    <div className="modeler-slot-actions">
                        {button('Assign', 'Gives the selected faces this slot\'s material', () => assign(mesh))}
                        {button('Select', 'Selects the faces with this slot\'s material', () => selectSlot(mesh, true))}
                        {button('Deselect', 'Deselects the faces with this slot\'s material', () => selectSlot(mesh, false))}
                    </div>
                ) as HTMLElement : []}
                {current ? editor(current, swatch) : []}
            </section>
        ) as HTMLElement;
    };

    return { section, addSlot, removeSlot, useMaterial, assign, selectSlot, picked };
}
