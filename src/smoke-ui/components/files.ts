/** Options for {@link pickFiles}. */
export interface PickFilesOptions {
    /** File types to offer, as extensions (`.glb`) or MIME types (`image/*`); every type when left out. */
    accept?: string | readonly string[];
    /** Whether more than one file can be chosen. Default `false`. */
    multiple?: boolean;
}

/**
 * Opens the browser's file dialog and resolves with the chosen files, or with none when it is
 * cancelled. Call it from a user gesture, such as a click or a menu item.
 *
 * The hidden `<input type="file">` stays in the page while the dialog is open and is removed once
 * it closes: Safari drops the `change` event of an input that is not in the page.
 *
 * ```ts
 * const [file] = await pickFiles({ accept: ['.json', 'application/json'] });
 * if (file) load(await file.text());
 * ```
 */
export function pickFiles(options: PickFilesOptions = {}): Promise<File[]> {
    return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = options.multiple ?? false;
        if (options.accept !== undefined) input.accept = typeof options.accept === 'string' ? options.accept : options.accept.join(',');
        input.hidden = true;
        document.body.append(input);
        const done = (files: File[]): void => {
            input.remove();
            resolve(files);
        };
        input.addEventListener('change', () => done([...(input.files ?? [])]), { once: true });
        input.addEventListener('cancel', () => done([]), { once: true });
        input.click();
    });
}
