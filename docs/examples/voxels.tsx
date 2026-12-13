import { buildColorPalette, Clock, VoxelVolume } from "@n3rdw1z4rd/core";
import { buildVoxelGeometry, Renderer } from "@n3rdw1z4rd/core/three";
import { DirectionalLight, HemisphereLight, Mesh, MeshLambertMaterial, PerspectiveCamera, Scene } from "three";

export default (el: HTMLElement) => {
    el.style.padding = "0";
    const palette = buildColorPalette(4, 4); // greys, then 4 shades of 14 colours

    // a little island: a grass slab, a stone tower and a tree
    const model = new VoxelVolume(16, 16, 16);
    model.fill({ x: 0, y: 0, z: 0, width: 16, height: 1, depth: 16 }, 4 + 3 * 4); // green
    model.fill({ x: 2, y: 1, z: 2, width: 4, height: 7, depth: 4 }, 2); // grey
    model.fill({ x: 11, y: 1, z: 11, width: 1, height: 4, depth: 1 }, 4 + 9 * 4); // brown
    model.fill({ x: 9, y: 5, z: 9, width: 5, height: 3, depth: 5 }, 4 + 3 * 4 + 1);

    const geometry = buildVoxelGeometry(model, { palette }); // culled, greedy-merged, with AO
    geometry.translate(-8, 0, -8);
    const mesh = new Mesh(geometry, new MeshLambertMaterial({ vertexColors: true }));

    const scene = new Scene();
    scene.add(mesh, new HemisphereLight(0xffffff, 0x444444, 2));
    const sun = new DirectionalLight(0xffffff, 1.5);
    sun.position.set(5, 10, 7);
    scene.add(sun);

    const camera = new PerspectiveCamera(45, 1, 0.1, 200);
    camera.position.set(22, 18, 22);
    camera.lookAt(0, 3, 0);

    const renderer = new Renderer({ antialias: true });
    el.append(renderer.domElement);

    const clock = new Clock();
    clock.start((dt) => {
        if (renderer.resize()) { // sizes itself to the example's box
            camera.aspect = renderer.aspectRatio;
            camera.updateProjectionMatrix();
        }
        mesh.rotation.y += dt * 0.4;
        renderer.render(scene, camera);
    });

    return () => { clock.stop(); renderer.dispose(); geometry.dispose(); };
};
