import { Button, Dock, DockHost, DockLayout, HOST } from "@n3rdw1z4rd/core/smoke-ui/components";

export default (el: HTMLElement) => {
    const layout = new DockLayout(null, [ // null: not kept in localStorage
        { id: "palette", width: 180, left: HOST, top: HOST },
        { id: "scene", width: 200, right: HOST, top: HOST },
        { id: "model", width: 200, right: HOST, below: "scene" },
    ]);
    const lines = (n: number) => <div>{Array.from({ length: n }, (_, i) => <div>line {i + 1}</div>)}</div>;
    const view = <div style={{ display: "grid", placeItems: "center", height: "100%", opacity: 0.4 }}>the app's view</div>;

    // stackBelow: narrower than this, the windows stack under the view, as on a phone
    const host = (
        <DockHost layout={layout} center={view as HTMLElement} stackBelow={400}>
            <Dock id="palette" title="Palette">{lines(12)}</Dock>
            <Dock id="scene" title="Scene">{lines(4)}</Dock>
            <Dock id="model" title="Model"><Button onClick={() => layout.reset()}>reset layout</Button>{lines(3)}</Dock>
        </DockHost>
    ) as HTMLElement;
    host.style.height = "100%"; // the host needs a size: the view fills it and the windows float over it

    el.style.padding = "0";
    el.append(host);
};
