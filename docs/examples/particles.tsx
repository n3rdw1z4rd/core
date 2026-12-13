import { Clock, ParticleRenderer, ParticleSystem2d } from "@n3rdw1z4rd/core";

export default (el: HTMLElement) => {
    el.style.padding = "0";
    const renderer = new ParticleRenderer();
    const particles = new ParticleSystem2d(42); // the same seed always gives the same rules
    const clock = new Clock();

    renderer.appendTo(el); // sized to the example's box

    clock.start((dt) => {
        particles.update(renderer, dt);
        renderer.render();
    });

    return () => clock.stop();
};
