// The modeler's own styles. Colours and sizes come from smoke-ui's theme variables, as the
// editor's do.
export const MODELER_CSS = /* css */ `
.modeler {
    position: relative; width: 100%; height: 100%; overflow: hidden;
    background: #2a2d34; color: var(--smoke-fg); font: var(--smoke-font-size-md) var(--smoke-font-mono);
    --modeler-glass: color-mix(in srgb, var(--smoke-bg) 86%, transparent);
    --modeler-panel-w: 270px;
}
.modeler-stage { position: absolute; inset: 0; }
.modeler-canvas { display: block; width: 100%; height: 100%; outline: none; touch-action: none; }
.modeler-box-select {
    position: absolute; pointer-events: none; z-index: 1;
    border: 1px dashed var(--smoke-fg); background: color-mix(in srgb, var(--smoke-fg) 8%, transparent);
}
.modeler-toolbar, .modeler-left, .modeler-props, .modeler-status {
    position: absolute; background: var(--modeler-glass); backdrop-filter: blur(8px);
    border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-md);
}
.modeler-toolbar {
    top: 8px; left: 8px; right: 8px; display: flex; align-items: center; justify-content: space-between;
    gap: var(--smoke-spacing-sm); padding: 4px 6px; z-index: 3;
}
.modeler-toolbar-group { display: flex; align-items: center; gap: 4px; min-width: 0; }
.modeler-title { margin-left: 10px; color: var(--smoke-fg-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.modeler-button {
    height: 26px; padding: 0 10px; display: inline-flex; align-items: center; gap: 4px; cursor: pointer;
    background: var(--smoke-bg-elevated); color: var(--smoke-fg); font: inherit;
    border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-sm);
}
.modeler-button:hover:not(:disabled) { border-color: var(--smoke-accent); }
.modeler-button:disabled { opacity: 0.4; cursor: default; }
.modeler-button[aria-pressed="true"] { color: var(--smoke-accent); border-color: var(--smoke-accent); }
.modeler-modifier { display: flex; flex-direction: column; gap: 6px; }
.modeler-modifier-head { display: flex; align-items: center; justify-content: space-between; }
.modeler-axes, .modeler-modifier-actions { display: flex; gap: 4px; }
.modeler-axes .modeler-button { padding: 0 8px; }
.modeler-check { display: flex; align-items: center; gap: 6px; cursor: pointer; }
.modeler-left {
    top: 52px; left: 8px; bottom: 40px; width: var(--modeler-panel-w); z-index: 2;
    display: flex; flex-direction: column; overflow: hidden;
}
.modeler-pane { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
.modeler-pane[hidden] { display: none; }
.modeler-pane + .modeler-pane { border-top: 1px solid var(--smoke-border); }
.modeler-pane-title {
    display: flex; align-items: center; gap: 6px; padding: 5px 8px; flex: none;
    color: var(--smoke-fg-muted); font-size: var(--smoke-font-size-sm); text-transform: uppercase; letter-spacing: 0.06em;
}
.modeler-pane-sub { flex: 1; min-width: 0; text-transform: none; letter-spacing: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.modeler-pane-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 0 6px 6px; }
.modeler-pane-foot { flex: none; display: flex; gap: 6px; padding: 6px 8px; border-top: 1px solid var(--smoke-border); }
.modeler-pane-fold { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; padding: 0; background: none; border: 0;
    color: inherit; font: inherit; text-transform: inherit; letter-spacing: inherit; text-align: left; cursor: pointer; }
.modeler-pane-fold:hover { color: var(--smoke-fg); }
.modeler-pane-caret { flex: none; width: 10px; }
.modeler-pane[data-folded="true"] { flex: 0 0 auto; }
.modeler-pane[data-folded="true"] > .modeler-pane-body, .modeler-pane[data-folded="true"] > .modeler-pane-foot { display: none; }
.modeler-outliner .smoke-tree-label { flex: 1 1 auto; min-width: 0; white-space: nowrap; }
.modeler-outliner .smoke-tree-info { flex: none; padding-left: 6px; }
.modeler-props {
    top: 52px; right: 8px; bottom: 40px; width: var(--modeler-panel-w); z-index: 2; overflow: auto; padding: 4px 0;
}
.modeler-props[hidden] { display: none; }
.modeler-section { padding: 6px 10px 10px; }
.modeler-section + .modeler-section { border-top: 1px solid var(--smoke-border); }
.modeler-section > h3 {
    margin: 2px 0 6px; font-size: var(--smoke-font-size-sm); font-weight: normal;
    color: var(--smoke-fg-muted); text-transform: uppercase; letter-spacing: 0.06em;
}
.modeler-row { display: flex; gap: 8px; padding: 2px 0; }
.modeler-row > span:first-child { flex: none; width: 70px; color: var(--smoke-fg-muted); }
.modeler-row > span:last-child { min-width: 0; overflow-wrap: anywhere; }
.modeler-muted { color: var(--smoke-fg-muted); }
.modeler-small { font-size: var(--smoke-font-size-sm); margin: 6px 0 0; line-height: 1.4; }
.modeler-material { padding: 4px 0; }
.modeler-material-head { display: flex; align-items: center; gap: 6px; }
.modeler-material-head > span:nth-child(2) { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.modeler-swatch { flex: none; width: 14px; height: 14px; border-radius: 3px; border: 1px solid var(--smoke-border); }
.modeler-clip { display: flex; align-items: center; gap: 8px; padding: 2px 0; }
.modeler-clip > span:nth-child(2) { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.modeler-clip .modeler-button { width: 28px; padding: 0; justify-content: center; }
.modeler-notes { margin: 0; padding-left: 16px; font-size: var(--smoke-font-size-sm); line-height: 1.4; color: var(--smoke-fg-muted); }
.modeler-status {
    left: 8px; right: 8px; bottom: 8px; height: 26px; display: flex; align-items: center; gap: 12px; padding: 0 10px;
    font-size: var(--smoke-font-size-sm); color: var(--smoke-fg-muted); z-index: 2;
}
.modeler-status-version { flex: none; white-space: nowrap; font-variant-numeric: tabular-nums; }
.modeler-status-message { flex: 1; min-width: 0; color: var(--smoke-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.modeler-status-hint { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.modeler-empty {
    position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
    pointer-events: none; color: var(--smoke-fg-muted); text-align: center; padding: 0 320px;
}
.modeler-empty[hidden] { display: none; }
.modeler-empty > * { pointer-events: auto; }
.modeler-dropping::after {
    content: ''; position: absolute; inset: 4px; border: 2px dashed var(--smoke-accent); border-radius: var(--smoke-radius-md);
    pointer-events: none; z-index: 10;
}
.modeler-empty-actions { display: flex; gap: 8px; justify-content: center; }
.modeler-toolbar > .modeler-toolbar-group:first-child { flex: 1 1 auto; }
.modeler-tabs { flex: 1 1 auto; min-width: 0; display: flex; gap: 2px; margin-left: 8px; overflow-x: auto; scrollbar-width: none; }
.modeler-tabs::-webkit-scrollbar { display: none; }
.modeler-tabs .modeler-title { margin-left: 2px; }
.modeler-tab {
    flex: 0 1 auto; min-width: 5rem; max-width: 14rem; height: 26px; display: flex; align-items: center; gap: 2px; padding: 0 2px 0 10px;
    border: 1px solid transparent; border-radius: var(--smoke-radius-sm); color: var(--smoke-fg-muted); cursor: pointer; user-select: none;
}
.modeler-tab:hover { color: var(--smoke-fg); background: var(--smoke-bg-elevated); }
.modeler-tab-on { color: var(--smoke-fg); background: var(--smoke-bg-elevated); border-color: var(--smoke-border); }
.modeler-tab:focus-visible { outline: 2px solid var(--smoke-accent); outline-offset: -2px; }
.modeler-tab-name { flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.modeler-tab-close {
    flex: none; width: 20px; height: 20px; padding: 0; border: 0; border-radius: var(--smoke-radius-sm);
    background: none; color: inherit; font: inherit; cursor: pointer; opacity: 0.6;
}
.modeler-tab-close:hover { opacity: 1; background: color-mix(in srgb, var(--smoke-fg) 12%, transparent); }
.modeler-slots { display: flex; flex-direction: column; gap: 1px; margin-bottom: 6px; }
.modeler-slot { display: flex; align-items: center; gap: 6px; padding: 3px 6px; border-radius: var(--smoke-radius-sm); cursor: pointer; }
.modeler-slot:hover { background: var(--smoke-bg-elevated); }
.modeler-slot[aria-selected="true"] { background: color-mix(in srgb, var(--smoke-accent) 22%, transparent); }
.modeler-slot:focus-visible { outline: 2px solid var(--smoke-accent); outline-offset: -2px; }
.modeler-slot-name { flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.modeler-slot-actions { display: flex; gap: 4px; margin-bottom: 6px; }
.modeler-slot-actions .smoke-select { flex: 1 1 auto; min-width: 0; }
.modeler-material-editor { display: flex; flex-direction: column; gap: 4px; padding-top: 6px; border-top: 1px solid var(--smoke-border); }
.modeler-field { display: flex; align-items: center; gap: 8px; }
.modeler-field > span:first-child { flex: none; width: 70px; color: var(--smoke-fg-muted); }
.modeler-field > :last-child { flex: 1 1 auto; min-width: 0; }
.modeler-field input[type="color"] { height: 22px; padding: 0; border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-sm); background: none; cursor: pointer; }
.modeler-slider { display: flex; align-items: center; gap: 6px; }
.modeler-slider input[type="range"] { flex: 1 1 auto; min-width: 0; accent-color: var(--smoke-accent); }
.modeler-number, .modeler-text {
    font: inherit; color: var(--smoke-fg); background: var(--smoke-bg-elevated);
    border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-sm); padding: 2px 4px;
}
.modeler-number { width: 4.2em; flex: none; }
.modeler-text { width: 100%; box-sizing: border-box; }
.modeler-textures { display: flex; flex-direction: column; gap: 3px; margin-top: 4px; }
.modeler-texture { display: flex; align-items: center; gap: 4px; }
.modeler-texture-label { flex: none; width: 70px; color: var(--smoke-fg-muted); font-size: var(--smoke-font-size-sm); }
.modeler-texture-name { flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: var(--smoke-font-size-sm); }
.modeler-texture .modeler-button { height: 22px; padding: 0 6px; }
.modeler-uv {
    position: absolute; top: 52px; bottom: 40px; z-index: 2; display: flex; flex-direction: column; overflow: hidden;
    background: var(--modeler-glass); backdrop-filter: blur(8px);
    border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-md);
}
.modeler-uv[hidden] { display: none; }
.modeler-uv-head { display: flex; align-items: center; gap: 6px; }
.modeler-uv-title { text-transform: none; letter-spacing: 0; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.modeler-uv-canvas { flex: 1; min-height: 0; width: 100%; display: block; outline: none; touch-action: none; background: #121316; }
`;
