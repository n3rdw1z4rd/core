import { CanvasRenderer, findPath, Map2D, rng, type XY } from "@n3rdw1z4rd/core";

const SIZE = 24, TILE = 14;

export default (el: HTMLElement) => {
    const walls = new Map2D(0); // 0 = open, 1 = wall
    rng.seed = 7;
    for (let i = 0; i < 150; i++) walls.set(rng.range(0, SIZE), rng.range(0, SIZE), 1);

    const start: XY = { x: 1, y: 1 };
    let goal: XY = { x: SIZE - 2, y: SIZE - 2 };
    walls.set(start.x, start.y, 0);
    walls.set(goal.x, goal.y, 0);

    const renderer = new CanvasRenderer();
    renderer.resize(SIZE * TILE, SIZE * TILE);
    const tile = (x: number, y: number, color: string) =>
        renderer.drawRect(x * TILE + TILE / 2, y * TILE + TILE / 2, TILE - 1, TILE - 1, { color, filled: true });

    const draw = () => {
        // a wall or the edge of the grid can't be entered
        const cost = (x: number, y: number) =>
            x < 0 || y < 0 || x >= SIZE || y >= SIZE || walls.get(x, y) === 1 ? Infinity : 1;
        const path = findPath(start, goal, cost, { diagonal: true });

        renderer.clear();
        for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) tile(x, y, walls.get(x, y) ? "#555" : "#1a1a1a");
        for (const p of path) tile(p.x, p.y, "#4a9eff");
        tile(start.x, start.y, "#4caf50");
        tile(goal.x, goal.y, "#ff4477");
        renderer.drawText(6, SIZE * TILE - 6, path.length ? `${path.length} steps` : "no path", { color: "#fff" });
    };

    // click: move the goal; shift + click: toggle a wall
    renderer.canvas.addEventListener("click", (e) => {
        const x = Math.floor(e.offsetX / TILE), y = Math.floor(e.offsetY / TILE);
        if (e.shiftKey) walls.set(x, y, walls.get(x, y) ? 0 : 1);
        else goal = { x, y };
        draw();
    });

    draw();
    el.append(renderer.canvas, <p style={{ opacity: 0.7 }}>Click to move the goal; Shift + click toggles a wall.</p>);
};
