/**
 * The Markdown Browser's render timing, shared by its tests in a JSDOM running the real webview script
 * (media/markdownBrowser/main.js + blocks.js + marked): the window set-up, the documents, and the linear-time check
 * (`measureRatio`, `linearCheck`: twice the document in under LINEAR_RATIO times this process's CPU time).
 *
 * Used by mdBrowserFolding.dom.test.ts (MF-9, MF-12: the renderer in linear time, every npm test) and by
 * mdBrowserTimingMethod.perf.ts (MF-9-B, MF-9-C: the check itself, on demand with `npm run test:timing-method`).
 *
 * Memory (vscimpb190): every measurement window is closed and collected as soon as its timing is taken
 * (closeWindow), and V8 keeps no maps of a closed window for more collections (`--retain-maps-for-n-gc=0`), so at
 * most one measurement window is in memory.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { JSDOM } from 'jsdom';

// A closed jsdom window is garbage only once V8 lets go of its object maps, which it otherwise keeps for a few
// more full collections — and each map holds the window's whole context (see the header: vscimpb190).
setFlagsFromString('--retain-maps-for-n-gc=0');
// …and collected at once: otherwise V8 lets the heap grow well past the one window in use before it collects the
// closed ones. `gc` from a fresh context, so the file needs no command-line flag.
setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc') as () => void;

/** Close a measurement window and collect it, so at most one is in memory. */
export function closeWindow(w: Win): void {
    w.close();
    collect();
}

/** The longest a timing test may take: a render that never ends fails the test instead of hanging the run. */
export const TIMING_TEST_LIMIT = { timeout: 10 * 60_000 };

export const ROOT = join(__dirname, '..', '..', '..');
export const asset = (file: string): string => readFileSync(join(ROOT, 'media', 'markdownBrowser', file), 'utf-8');
export const MARKED = readFileSync(join(ROOT, 'node_modules', 'marked', 'lib', 'marked.umd.js'), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Win = any;

export function setup(): Win {
    const body = asset('index.html').split('<body>')[1].split('<script')[0].replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const window = dom.window as Win;
    window.acquireVsCodeApi = () => ({ postMessage: () => undefined, setState: () => undefined });
    window.eval(MARKED);
    window.eval(readFileSync(join(ROOT, 'media', 'shared', 'mdQuestions.js'), 'utf-8'));
    window.eval(asset('blocks.js'));
    window.eval(asset('teamReview.js'));
    window.eval(asset('main.js'));
    return window;
}
export const show = (window: Win, text: string, filePath = '/ws/doc.md'): void => {
    window.dispatchEvent(new window.MessageEvent('message', { data: { type: 'mdContent', content: text, filePath, crlf: false } }));
};
/** Twice the work in at most this many times the time: linear is about 2, quadratic about 4. */
export const LINEAR_RATIO = 3;
/**
 * The size from which the timing tests' documents count as large (`window.__mdbLargeDocChars`, in place of the
 * page's LARGE_DOC_CHARS of 200,000): rendered in batches that yield and laid out lazily at a tenth of the size,
 * so the linear-time checks measure that path at 500 sections instead of 2,000 (see the header).
 */
export const LARGE_AT = 20_000;
export const largeAt = (w: Win): void => { w.__mdbLargeDocChars = LARGE_AT; };

/** A large document: `sections` level-2 sections of one paragraph each. */
export const largeDoc = (sections: number): string => {
    const parts: string[] = [];
    const filler = 'the quick brown fox jumps over the lazy dog and keeps on running past the fence';
    for (let i = 0; i < sections; i++) { parts.push(`## Section ${i}`, '', `text ${i} ${filler}`, ''); }
    return parts.join('\n');
};

/** A large document with the reading notation: per section a provenance div, two trace citations, a span and a records div. */
export const notationDoc = (sections: number): string => {
    const parts: string[] = [];
    for (let i = 0; i < sections; i++) {
        parts.push(`## Section ${i}`, '', '::: {.provenance}', `_Extrapolated — see iterations/notes_${i}.md._`, ':::', '',
            `Rights scoped to node ${i} apply to its subtree (-> C${i}.1) and to [its children]{.aside} (-> TR-${i}, BQ-${i}).`, '',
            '::: records', '| Id | Given | Then |', '| --- | --- | --- |', `| R-${i} | a node | it applies |`, ':::', '');
    }
    return parts.join('\n');
};

/**
 * Render a large document in a fresh window until it is done. Timed as this process's CPU time
 * (process.cpuUsage), not wall-clock time: the waits between the render's batches and the turns other
 * processes get on a busy machine are not counted.
 */
export async function renderTimed(sections: number, patch?: (w: Win) => void, expectBatches = false, make: (n: number) => string = largeDoc): Promise<{ ms: number; wallMs: number; w: Win }> {
    const w = setup();
    try {
        patch?.(w);
        const text = make(sections);
        const area = w.document.getElementById('contentArea');
        const cpu = process.cpuUsage();
        const started = performance.now();
        show(w, text);
        if (expectBatches) { assert.equal(area.getAttribute('aria-busy'), 'true', 'not done in one task: the window gets turns'); }
        while (area.getAttribute('aria-busy') === 'true') { await new Promise((r) => setTimeout(r, 5)); }
        const used = process.cpuUsage(cpu);
        return { ms: (used.user + used.system) / 1000, wallMs: performance.now() - started, w };
    } catch (e) {
        closeWindow(w);
        throw e;
    }
}

export interface RatioOptions {
    rounds?: number;
    /** Changes each window before it renders. */
    patch?: (w: Win) => void;
    /** Asserts the render yields between batches (a large document). */
    expectBatches?: boolean;
    /** The document of `n` sections (default: largeDoc). */
    make?: (n: number) => string;
}

/**
 * How much longer twice the document takes: the sizes interleaved (n, 2n, n, 2n, …) for `rounds` rounds (default
 * 3), the least CPU time of each size compared, so a burst of load on one run does not decide it. Answers the
 * ratio, a message naming both sizes' times, and the last round's window of the larger size (the caller closes
 * it). One window is open at a time: every other one is closed as soon as its time is taken.
 */
export async function measureRatio(n: number, opts: RatioOptions = {}): Promise<{ ratio: number; message: string; window: Win }> {
    const once: Array<{ ms: number; wallMs: number }> = [];
    const twice: Array<{ ms: number; wallMs: number }> = [];
    const rounds = opts.rounds ?? 3;
    let window: Win;
    for (let r = 0; r < rounds; r++) {
        const small = await renderTimed(n, opts.patch, opts.expectBatches, opts.make);
        closeWindow(small.w);
        once.push({ ms: small.ms, wallMs: small.wallMs });
        const large = await renderTimed(2 * n, opts.patch, opts.expectBatches, opts.make);
        if (r === rounds - 1) { window = large.w; } else { closeWindow(large.w); }
        twice.push({ ms: large.ms, wallMs: large.wallMs });
    }
    const least = (xs: Array<{ ms: number }>): number => Math.min(...xs.map((x) => x.ms));
    const ratio = least(twice) / least(once);
    const wall = Math.min(...twice.map((x) => x.wallMs)) / Math.min(...once.map((x) => x.wallMs));
    const message = `twice the document took ${ratio.toFixed(2)}x the CPU time (${least(once).toFixed(0)} ms for ${n} sections, `
        + `${least(twice).toFixed(0)} ms for ${2 * n}; wall-clock ${wall.toFixed(2)}x); linear is about 2, quadratic about 4`;
    return { ratio, message, window };
}

/**
 * The linear-time check: {@link measureRatio}, and when the ratio reaches {@link LINEAR_RATIO} it is measured
 * once more and the lower of the two counts — a quadratic render fails both, a burst of load seldom hits both.
 * The window answered is the second measurement's (any window of the larger size serves the caller's checks):
 * the first is closed before the second measurement opens its own.
 */
export async function linearCheck(n: number, opts: RatioOptions = {}): Promise<{ ratio: number; message: string; window: Win }> {
    const first = await measureRatio(n, opts);
    if (first.ratio < LINEAR_RATIO) { return first; }
    closeWindow(first.window);
    const again = await measureRatio(n, opts);
    const better = again.ratio < first.ratio ? again : first;
    return {
        ratio: better.ratio,
        message: `${better.message} (measured twice: ${first.ratio.toFixed(2)}x, then ${again.ratio.toFixed(2)}x)`,
        window: again.window,
    };
}
