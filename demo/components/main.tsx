import { Dock, DockHost, DockLayout, HOST } from '../../src/smoke-ui/components';

// laid out as the voxel editor is: Palette on the left; Scene top right, Model under it, View under that
const layout = new DockLayout('smoke-ui-components.demo.windows', [
    { id: 'palette', width: 220, left: HOST, top: HOST },
    { id: 'scene', width: 260, right: HOST, top: HOST },
    { id: 'model', width: 260, right: HOST, below: 'scene' },
    { id: 'view', width: 260, right: HOST, below: 'model' },
]);

const filler = (n: number) => <div className="filler">{Array.from({ length: n }, (_, i) => <div>line {i + 1}</div>)}</div>;
const view = <div className="view">center</div> as HTMLElement;

document.getElementById('app')!.append(
    <div className="bar">
        smoke-ui-components · docks: drag a window by its title or any empty part; edges and corners resize; ▾ rolls it up
        <button onClick={() => layout.reset()}>Reset layout</button>
    </div>,
    <DockHost layout={layout} center={view}>
        <Dock id="palette" title="Palette">{filler(40)}</Dock>
        <Dock id="scene" title="Scene">{filler(6)}</Dock>
        <Dock id="model" title="Model"><div className="filler"><button>a button (doesn't move it)</button></div>{filler(6)}</Dock>
        <Dock id="view" title="View">{filler(5)}</Dock>
    </DockHost>,
);
