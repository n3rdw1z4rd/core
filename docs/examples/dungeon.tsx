import { CanvasRenderer, GenerateDoors, GenerateRooms, GenerateWalls, rng, Signal, TILE_FLOOR, TILE_PATH } from "@n3rdw1z4rd/core";
import { Panel, SeedField, Slider } from "@n3rdw1z4rd/core/smoke-ui/components";

const TILE = 4; // pixels per tile

export default (el: HTMLElement) => {
    const seed = new Signal(1234);
    const extra = new Signal(3);
    const renderer = new CanvasRenderer();
    renderer.resize(64 * TILE, 64 * TILE);

    const draw = () => {
        rng.seed = seed.get(); // GenerateRooms draws from the shared rng
        const { map, paths } = GenerateRooms({ rooms: { size: 64 }, paths: { extraPaths: extra.get(), extraPathDensity: 1 } });
        const doors = GenerateDoors(map, paths);
        const walls = GenerateWalls(map);

        renderer.clear();
        renderer.drawRect(32 * TILE, 32 * TILE, 64 * TILE, 64 * TILE, { color: "#111", filled: true });
        // rectangles are positioned by their centre
        const tile = (x: number, y: number, color: string) =>
            renderer.drawRect(x * TILE + TILE / 2, y * TILE + TILE / 2, TILE, TILE, { color, filled: true });
        map.forEach((x, y, n) => {
            if (n === TILE_FLOOR) tile(x, y, "#4a6b8a");
            else if (n === TILE_PATH) tile(x, y, "#8a7a4a");
        });
        for (const { x, y } of walls) tile(x, y, "#333");
        for (const { x, y } of doors) tile(x, y, "#e0a030");
    };

    const stop = [seed.subscribe(draw), extra.subscribe(draw)];

    el.append(
        <div style={{ display: "flex", gap: "16px", flexWrap: "wrap", alignItems: "flex-start" }}>
            {renderer.canvas}
            <Panel title="dungeon">
                <SeedField signal={seed} />
                <Slider label="extra paths" signal={extra} min={0} max={10} />
            </Panel>
        </div>,
    );
    return () => stop.forEach((s) => s());
};
