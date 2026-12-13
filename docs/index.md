---
layout: home

hero:
  name: "@n3rdw1z4rd/core"
  text: A TypeScript toolkit for games, graphics and editors
  tagline: The shared plumbing that kept getting copy-pasted between projects, in one place so it only has to be fixed once.
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: API reference
      link: /api/@n3rdw1z4rd/core/
    - theme: alt
      text: GitHub
      link: https://github.com/n3rdw1z4rd/core

features:
  - title: Core
    details: Math helpers, a deterministic seedable RNG, signals and events, an input system with action maps, an ECS, maps and A*, dungeon generation, canvas and WebGL helpers.
    link: /guide/getting-started
  - title: Three.js helpers
    details: A scene World with component schemas and JSON saves, an editor camera, picking, and voxel meshing with greedy merging and ambient occlusion.
    link: /three/
  - title: Node graphs
    details: A graph document format with typed pins, nodes written as scripts, a lazy evaluator that runs anywhere, and an editor for it.
    link: /graph/
  - title: smoke-ui
    details: A tiny JSX runtime with Signal-based reactivity and no virtual DOM, plus themeable panels, controls, dialogs, toolbars, trees, docks and touch controls.
    link: /smoke-ui/
  - title: Tooling
    details: Vite plugins for decorators, JSX and build manifests, and an Electron main process that turns a web build into a self-updating desktop app.
    link: /tooling/vite
---
