/**
 * The Asset Library's search: what a query in its search box matches.
 *
 * - words: each must be found somewhere (in any order; case doesn't matter)
 * - a word with `*` (any run of characters) or `?` (any one character): it must match a whole
 *   text (`crate*`: starting with "crate"; `*_0?`: ending in "_0" and one more)
 * - `-word` (or `-pattern*`): leaves out what matches it
 * - `/regular expression/flags`: the whole query is one (case-insensitive unless flags are given)
 *
 * Something matches if any of its texts does (an asset's name, its path, its import's name).
 *
 * @category Modeler
 */
export type LibraryMatcher = (texts: (string | undefined)[]) => boolean;

/** A query as a matcher; for a regular expression that won't compile, the reason instead. @category Modeler */
export function parseLibraryQuery(query: string): { match: LibraryMatcher } | { error: string } {
    const q = query.trim();
    if (!q) return { match: () => true };

    const regex = q.match(/^\/(.*)\/([a-z]*)$/s);
    if (regex && regex[1]) {
        try {
            const re = new RegExp(regex[1], regex[2] || 'i');
            return { match: (texts) => texts.some((t) => t !== undefined && re.test(t)) };
        } catch (e) {
            return { error: (e as Error).message };
        }
    }

    const terms = q.split(/\s+/).map((word) => {
        const exclude = word.length > 1 && word.startsWith('-');
        const w = (exclude ? word.slice(1) : word).toLowerCase();
        const test = /[*?]/.test(w)
            ? ((re) => (t: string) => re.test(t))(new RegExp(`^${w.split('').map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('')}$`, 's'))
            : (t: string) => t.includes(w);
        return { exclude, test };
    });
    return {
        match: (texts) => {
            const lower = texts.filter((t): t is string => t !== undefined).map((t) => t.toLowerCase());
            return terms.every(({ exclude, test }) => lower.some(test) !== exclude);
        },
    };
}
