/**
 * The pure parts of adding a suggested todo (sugtodos1): the fresh date code for an id, the lines the added todo and
 * its origin get in their notes. vscode-free.
 */

/** The date code inside an id: `_` and four letters of the code's alphabet, followed by `-` or the end. */
const DATE_CODE = /_([a-zäñößü]{4})(?=-|$)/g;

/**
 * `id` with date code `code` in place of its own (the last one, `vsbhide1_algh-bridge` → `vsbhide1_alnv-bridge`);
 * an id without one gets it after its stem, before the first `-` (`fix-it` → `fix_alnv-it`), or at its end.
 */
export function freshDateCodeId(id: string, code: string): string {
    const trimmed = id.trim();
    const matches = [...trimmed.matchAll(DATE_CODE)];
    const last = matches[matches.length - 1];
    if (last && last.index !== undefined) {
        return `${trimmed.slice(0, last.index)}_${code}${trimmed.slice(last.index + last[0].length)}`;
    }
    const dash = trimmed.indexOf('-');
    return dash > 0 ? `${trimmed.slice(0, dash)}_${code}${trimmed.slice(dash)}` : `${trimmed}_${code}`;
}

/** Where a suggestion came from, as the notes name it: `<quest>/<todo>`, `<quest>` with its run, or undefined. */
export function originLabel(filedBy: Record<string, string> | undefined): string | undefined {
    if (!filedBy?.quest) { return undefined; }
    return filedBy.todo ? `${filedBy.quest}/${filedBy.todo}` : filedBy.run ? `${filedBy.quest} (run ${filedBy.run})` : filedBy.quest;
}

/** `notes` with `line` appended on a line of its own. */
export function appendNote(notes: unknown, line: string): string {
    const text = typeof notes === 'string' ? notes.trimEnd() : '';
    return text ? `${text}\n${line}` : line;
}

/** The line an added todo gets: `[suggested by <origin>]`. */
export function suggestedByNote(origin: string): string {
    return `[suggested by ${origin}]`;
}

/** The line the origin todo gets: `[suggested todo added to <quest> as <id>]`. */
export function addedToNote(quest: string, id: string): string {
    return `[suggested todo added to ${quest} as ${id}]`;
}
