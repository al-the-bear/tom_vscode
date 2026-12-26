/**
 * The tail of a command's output (the idea remote_control, part-qa: a Needs attention run action started from the
 * phone shows the end of its output): the stream's chunks are split on line ends (`\n`, `\r\n`, a bare `\r` starting the
 * line again as a terminal does), terminal control sequences (ANSI CSI and OSC sequences, other escapes, control
 * characters but the tab) are removed, at most `maxLines` lines are kept and each is cut to `maxLineLength` characters.
 *
 * Pure and vscode-free. Tested in `__tests__/outputTail.test.ts`.
 */

/** ANSI CSI (`ESC [ … final`), OSC (`ESC ] … BEL | ESC \`) and two-character escapes. */
// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
/** A whole escape at the start of a text. */
const ESCAPE_AT_START = new RegExp(`^(?:${ESCAPES.source})`);
/** Control characters but tab, line feed and carriage return. */
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

/** `text` without terminal control sequences (line ends kept). */
export function stripControlSequences(text: string): string {
    return text.replace(ESCAPES, '').replace(CONTROLS, '');
}

/** A line cut to `max` characters, the cut marked with `…`. */
export function cutLine(line: string, max: number): string {
    return line.length > max ? `${line.slice(0, Math.max(0, max - 1))}…` : line;
}

/** The last lines of a stream. */
export class OutputTail {
    private readonly lines: string[] = [];
    /** The line being written (no line end yet). */
    private current = '';
    /** A control sequence cut between two chunks, joined with the next chunk. */
    private pending = '';

    constructor(private readonly maxLines = 200, private readonly maxLineLength = 400) {}

    /** Add a chunk of the stream. */
    push(chunk: string): void {
        let text = this.pending + chunk;
        this.pending = '';
        // An escape whose end is in the next chunk: kept back.
        const cut = text.lastIndexOf('\x1b');
        if (cut >= 0 && cut > text.length - 32 && !ESCAPE_AT_START.test(text.slice(cut))) {
            this.pending = text.slice(cut);
            text = text.slice(0, cut);
        }
        // A `\r` at the end may be the first half of `\r\n`: decided with the next chunk.
        if (text.endsWith('\r')) {
            this.pending = `\r${this.pending}`;
            text = text.slice(0, -1);
        }
        const clean = stripControlSequences(text).replace(/\r\n/g, '\n');
        for (const ch of clean.split(/(\n|\r)/)) {
            if (ch === '\n') { this.endLine(); } else if (ch === '\r') { this.current = ''; } else { this.current += ch; }
        }
        if (this.current.length > this.maxLineLength * 4) { this.current = this.current.slice(-this.maxLineLength * 4); }
    }

    private endLine(): void {
        this.lines.push(cutLine(this.current, this.maxLineLength));
        this.current = '';
        if (this.lines.length > this.maxLines) { this.lines.splice(0, this.lines.length - this.maxLines); }
    }

    /** The last `n` lines (default all kept), the unfinished one included. */
    last(n = this.maxLines): string[] {
        const all = this.current ? [...this.lines, cutLine(this.current, this.maxLineLength)] : [...this.lines];
        return all.slice(-n);
    }

    /** The last `n` lines as one text. */
    text(n = this.maxLines): string {
        return this.last(n).join('\n');
    }
}
