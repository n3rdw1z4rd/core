import { zip } from '../zip';
import type { ExportFiles } from './export';

const MIME: Record<string, string> = {
    '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.obj': 'model/obj', '.mtl': 'text/plain', '.stl': 'model/stl',
    '.bin': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.zip': 'application/zip',
};
const mimeOf = (name: string) => MIME[(/\.[^.]+$/.exec(name)?.[0] ?? '').toLowerCase()] ?? 'application/octet-stream';
const bytesOf = (content: string | Uint8Array) => (typeof content === 'string' ? new TextEncoder().encode(content) : content);
const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/** Whether this browser can save into a folder it asks for (Chromium, and the desktop app). @category Modeler */
export const canPickFolder = (): boolean => typeof (globalThis as any).showDirectoryPicker === 'function';

/** Downloads one file, as a browser does. @category Modeler */
export function download(name: string, content: string | Uint8Array): void {
    const url = URL.createObjectURL(new Blob([bytesOf(content) as BlobPart], { type: mimeOf(name) }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * Saves files: where this browser can ask where (Chromium and the desktop app), one file with a
 * save dialog and several into a folder chosen; elsewhere, one file as a download and several as
 * a zip (`zipName`). Resolves to false if the dialog was cancelled.
 *
 * @category Modeler
 */
export async function saveFiles(files: ExportFiles, zipName = 'model.zip'): Promise<boolean> {
    const names = Object.keys(files);
    if (!names.length) return false;
    const g = globalThis as any;
    try {
        if (names.length === 1 && typeof g.showSaveFilePicker === 'function') {
            const [name] = names;
            const ext = /\.[^.]+$/.exec(name)?.[0] ?? '';
            const handle = await g.showSaveFilePicker({ suggestedName: name, id: 'n3rdw1z4rd-modeler-export', types: ext ? [{ description: ext.slice(1).toUpperCase(), accept: { [mimeOf(name)]: [ext] } }] : undefined });
            const out = await handle.createWritable();
            await out.write(bytesOf(files[name]));
            await out.close();
            return true;
        }
        if (names.length > 1 && canPickFolder()) {
            const dir = await g.showDirectoryPicker({ mode: 'readwrite', id: 'n3rdw1z4rd-modeler-export' });
            for (const name of names) {
                const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
                await out.write(bytesOf(files[name]));
                await out.close();
            }
            return true;
        }
    } catch (e) {
        if (isAbort(e)) return false;
        throw e;
    }
    if (names.length === 1) download(names[0], files[names[0]]);
    else download(zipName, zip(files));
    return true;
}
