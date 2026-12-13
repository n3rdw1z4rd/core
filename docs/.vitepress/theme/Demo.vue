<script setup lang="ts">
// A live example: runs docs/examples/<name>.tsx in the browser. An example's default export
// gets the element to fill and may return a cleanup function, called when the page changes.
import { onMounted, onBeforeUnmount, ref } from "vue";

const props = withDefaults(defineProps<{ name: string; height?: string; light?: boolean }>(), { height: "320px" });

type Example = { default: (el: HTMLElement) => void | (() => void) | Promise<void | (() => void)> };
const examples = import.meta.glob<Example>("../../examples/*.tsx");

const host = ref<HTMLElement>();
const error = ref("");
let cleanup: void | (() => void);
let gone = false;

onMounted(async () => {
    const load = examples[`../../examples/${props.name}.tsx`];
    if (!load) { error.value = `no example named "${props.name}"`; return; }
    try {
        const run = (await load()).default;
        if (gone || !host.value) return;
        cleanup = await run(host.value);
        if (gone) cleanup?.();
    } catch (e) {
        error.value = String(e);
        console.error(e);
    }
});

onBeforeUnmount(async () => {
    gone = true;
    cleanup?.();
    // smoke-ui nodes: run their cleanups and unbind their signals
    const nodes = [...(host.value?.childNodes ?? [])];
    if (nodes.length) {
        const { unmount } = await import("@n3rdw1z4rd/core/smoke-ui");
        for (const node of nodes) unmount(node);
    }
});
</script>

<template>
    <div class="demo" :class="{ light }">
        <div class="demo-label">live example</div>
        <ClientOnly>
            <div ref="host" class="demo-host" :style="{ height }" />
        </ClientOnly>
        <div v-if="error" class="demo-error">{{ error }}</div>
    </div>
</template>
