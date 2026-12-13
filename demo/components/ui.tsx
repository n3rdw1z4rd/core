import { Signal } from '../../src/signal';
import {
    ActionBar, ActionButton, alertBox, BottomSheet, Button, FullscreenButton, Menu, Meter, PadButton, PageConsole, Panel,
    promptBox, Select, StatusBar, Stick, toast, Tree, Vec3Group, type TreeNode,
} from '../../src/smoke-ui/components';

// the components built for phase 1 of the consolidation, side by side
const playing = new Signal(false);
const paused = new Signal(false);
const hp = new Signal(72);
const fps = new Signal('60 fps');
const message = new Signal<string | { text: string; error?: boolean } | null>('Ready');
const stick = new Signal('x 0.00 · y 0.00');
const consoleOpen = new Signal(false);
const sheet = new Signal(0.45);
const [w, h, d] = [new Signal(16), new Signal(16), new Signal(8)];

let next = 4;
const nodes = new Signal<TreeNode[]>([
    { id: 'g1', label: 'House', info: '2 objects', children: [{ id: 'o1', label: 'Walls' }, { id: 'o2', label: 'Roof', hidden: true }] },
    { id: 'g2', label: 'Garden', info: 'empty', children: [] },
    { id: 'o3', label: 'Tree' },
]);
const selected = new Signal<string | null>('o1');

/** the tree's data, with node `id` moved under `parent` (null: the top) */
function moveNode(list: TreeNode[], id: string, parent: string | null): TreeNode[] {
    let taken: TreeNode | undefined;
    const without = (l: TreeNode[]): TreeNode[] => l.flatMap((n) => {
        if (n.id === id) { taken = n; return []; }
        return [n.children ? { ...n, children: without(n.children) } : n];
    });
    const rest = without(list);
    if (!taken) return list;
    if (parent === null) return [...rest, taken];
    const into = (l: TreeNode[]): TreeNode[] => l.map((n) => n.id === parent ? { ...n, children: [...(n.children ?? []), taken!] } : n.children ? { ...n, children: into(n.children) } : n);
    return into(rest);
}
const editNode = (id: string, change: (n: TreeNode) => TreeNode) => {
    const walk = (l: TreeNode[]): TreeNode[] => l.map((n) => n.id === id ? change(n) : n.children ? { ...n, children: walk(n.children) } : n);
    nodes.set(walk(nodes.get()));
};

const stage = (
    <div className="stage">
        <StatusBar message={message} hint="Drag the grip · F2 renames">{Signal.computed(() => (playing.get() ? 'playing' : 'building'))}{fps}</StatusBar>
        <ActionBar label="demo" floating>
            <ActionButton label="play / stop (space)" icon={Signal.computed(() => (playing.get() ? 'stop' : 'play'))} active={playing} onClick={() => playing.set(!playing.get())} />
            <ActionButton label="pause (p)" icon={Signal.computed(() => (paused.get() ? 'play' : 'pause'))} hidden={Signal.computed(() => !playing.get())} onClick={() => paused.set(!paused.get())} />
            <ActionButton label="add a node" icon="plus" onClick={() => { nodes.set([...nodes.get(), { id: `o${next}`, label: `Thing ${next++}` }]); toast('Added a node', { kind: 'success' }); }} />
            <ActionButton label="console" icon="code" active={consoleOpen} onClick={() => consoleOpen.set(!consoleOpen.get())} />
            <FullscreenButton />
        </ActionBar>
        <BottomSheet label="Scene" fraction={sheet}>
            <Tree label="Scene" nodes={nodes} selected={selected} filter
                onActivate={(id) => toast(`Activated ${id}`)}
                onRename={(id, name) => editNode(id, (n) => ({ ...n, label: name }))}
                onToggleHidden={(id) => editNode(id, (n) => ({ ...n, hidden: !n.hidden }))}
                onMove={(id, parent) => nodes.set(moveNode(nodes.get(), id, parent))} />
        </BottomSheet>
    </div>
);

const recent = ['castle.vox', 'tree.vox', 'boat.vox'];
const panel = (
    <Panel title="menus, prompts, meters">
        <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
            <Menu label="File" items={() => [
                { label: 'New…', shortcut: 'Alt+N', onSelect: () => toast('New') },
                { label: 'Recent', items: () => recent.map((r) => ({ label: r, onSelect: () => toast(`Open ${r}`) })) },
                { label: 'Export', items: [{ label: '.vox', onSelect: () => toast('Exported .vox') }, { label: '.obj', disabled: true }] },
                'separator',
                { label: 'Settings…', shortcut: 'Ctrl+,', onSelect: () => void alertBox('Settings', 'Nothing here yet.') },
            ]} />
            <Select placeholder="Examples" options={[{ value: 'pendulum', label: 'Pendulum' }, { value: 'tower', label: 'Tower' }]} onPick={(v) => toast(`Loaded ${v}`)} />
            <Button onClick={async () => {
                const v = await promptBox('New user', { message: 'Make an account.', fields: [
                    { name: 'name', label: 'Name', required: true },
                    { name: 'role', label: 'Role', type: 'select', options: [{ value: 'player', label: 'Player' }, { value: 'designer', label: 'Designer' }] },
                    { name: 'admin', label: 'Admin', type: 'checkbox' },
                ] });
                if (v) message.set(`Made ${v.name} (${v.role})`); else message.set({ text: 'Cancelled', error: true });
            }}>Prompt…</Button>
            <Button onClick={() => toast('Something went wrong', { kind: 'error' })}>Error toast</Button>
        </div>
        <Meter label="Health" value={hp} min={0} max={100} text={Signal.computed(() => `${hp.get()} / 100`)}
            color={Signal.computed(() => (hp.get() < 30 ? 'var(--smoke-danger)' : 'var(--smoke-success)'))} />
        <Meter value={Signal.computed(() => hp.get() / 100)} thin />
        <div style={{ display: 'flex', gap: '6px', margin: '8px 0 12px' }}>
            <Button onClick={() => hp.set(Math.max(0, hp.get() - 15))}>Hit</Button>
            <Button onClick={() => hp.set(Math.min(100, hp.get() + 15))}>Heal</Button>
        </div>
        <Vec3Group title="Size" x={w} y={h} z={d} fields step={1} min={1} max={256} />
    </Panel>
);

const touch = (
    <Panel title="touch">
        <div className="touch">
            <Stick floating label="DRAG" onChange={(x, y) => stick.set(`x ${x.toFixed(2)} · y ${y.toFixed(2)}`)} />
            <PadButton label="A" repeat onPress={(r) => { if (!r) console.log('A pressed'); }} />
        </div>
        <p style={{ color: '#888' }}>{stick}</p>
    </Panel>
);

let frames = 0, last = performance.now();
const tick = (t: number) => {
    frames++;
    if (t - last > 500) { fps.set(`${Math.round(frames * 1000 / (t - last))} fps`); frames = 0; last = t; }
    requestAnimationFrame(tick);
};
requestAnimationFrame(tick);

document.getElementById('app')!.append(stage, panel, touch, <PageConsole open={consoleOpen} />);
console.log('The page console copies console.log here.');
