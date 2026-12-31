/**
 * The Markdown Browser timing method's own self-tests (testtiming9): does the linear-time check of
 * _mdBrowserTiming.ts (`measureRatio`, `linearCheck`; MF-9 and MF-12 of mdBrowserFolding.dom.test.ts use it) catch
 * what it is meant to catch? On demand, not in every npm test (the `test:*` globs take `*.test.js` only): run it
 * with `npm run test:timing-method` when measureRatio, linearCheck, renderTimed or LINEAR_RATIO change.
 *
 *   MF-9-B the rule tells linear from quadratic: on counted work, and measured — the real renderer made
 *          quadratic (work per marked.parser call in proportion to the calls before it) fails the check; and a
 *          reading-div `start` that searches the whole remaining source (not only the paragraph) makes the render of
 *          a document lexed whole quadratic and fails the check — the bound blocks.js mdbReadingBlockStart keeps (the
 *          page's small parts would also bound it)
 *   MF-9-C the check holds on a busy machine: a CPU burner on every core for the whole measurement
 *
 * Sizes (testtiming3): the negative cases of MF-9-B were sized by running MF-9-B ten times on mbp (2026-12-29,
 * other sessions' load at 45-120 on 10 cores; bomber was not reachable): the quadratic renderer at 80 / 160
 * sections (3,000 units of work per earlier parser call) measured 3.34x-3.55x, the unbounded block start at 250 /
 * 500 paragraphs (1,750 units per character scanned) 3.46x-3.74x, against the bound of 3. At 500 / 1,000
 * paragraphs with a sixth of the work per character the unbounded start measured 2.83x-3.19x: too close. MF-9-C
 * renders 400 and 800 sections and measured 2.07x-2.35x under the burners.
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { LINEAR_RATIO, TIMING_TEST_LIMIT, closeWindow, linearCheck, measureRatio, type Win } from './_mdBrowserTiming.js';

/** Where injected busy work leaves its result, so it is not optimised away. */
let burnSink = 0;

/** CPU burners in other processes: one per core (every core busy), until stopped. */
function startBurners(): () => void {
    const kids = Array.from({ length: availableParallelism() }, () => spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore' }));
    return () => { for (const k of kids) { k.kill('SIGKILL'); } };
}

describe('the Markdown Browser timing method', () => {
    test('MF-9-B: the ratio rule tells linear from quadratic', TIMING_TEST_LIMIT, async (t) => {
        // Counted work: a linear render does twice the work for twice the document, a quadratic one four times.
        const work = { linear: (n: number): number => 3 * n + 40, quadratic: (n: number): number => n * n / 2 + 3 * n };
        for (const n of [2000, 4000, 12000]) {
            assert.ok(work.linear(2 * n) / work.linear(n) < LINEAR_RATIO, `linear passes at ${n}`);
            assert.ok(work.quadratic(2 * n) / work.quadratic(n) >= LINEAR_RATIO, `quadratic fails at ${n}`);
        }
        // Measured: the real renderer made quadratic — each marked.parser call (one per token group) does work in
        // proportion to the calls before it — fails the same measurement MF-9 passes.
        const quadratic = (w: Win): void => {
            let calls = 0;
            const parser = w.marked.parser;
            w.marked.parser = function (this: unknown, ...args: unknown[]): unknown {
                calls++;
                let x = 0;
                for (let i = 0, n = calls * 3000; i < n; i++) { x = (x * 31 + i) | 0; }
                burnSink ^= x;
                return parser.apply(this, args);
            };
        };
        // Small documents, much work per call: the quadratic part clearly outweighs jsdom's own linear cost. One
        // measurement of two rounds, as for the unbounded start below: linearCheck's second measurement guards a
        // passing render against a burst of load, and only the lower of the two would count.
        const m = await measureRatio(80, { patch: quadratic, rounds: 2 });
        closeWindow(m.window);
        t.diagnostic(`quadratic: ${m.message}`);
        assert.ok(m.ratio >= LINEAR_RATIO, `a quadratic render must fail the check: ${m.message}`);
        // The reading div's `start` searching the whole remaining source, as an unbounded one would: marked asks it
        // before every top-level paragraph with everything after it (the larger size's 500 paragraphs: some 2 million
        // characters), so the render is quadratic. A real search of the rest plus work in proportion to the characters it scans (a scan in
        // script, as the bounded one never does on the rest) makes that show above jsdom's own cost per paragraph.
        const unbounded = (w: Win): void => {
            // Lexed whole: in the page's small parts (LEX_PART_CHARS) the search would be bounded by the part.
            w.__mdbLexPartChars = 1e12;
            w.mdbReadingBlockStart = (src: string): number | undefined => {
                const m = /\n {0,3}:{3}/.exec(src);
                let x = 0;
                for (let i = 0, n = src.length * 1750; i < n; i++) { x = (x * 31 + i) | 0; }
                burnSink ^= x;
                return m ? m.index : undefined;
            };
        };
        // Many short paragraphs and no heading, lexed as one part (above).
        const shortParagraphs = (n: number): string => Array.from({ length: n }, (_, i) => `paragraph ${i}`).join('\n\n');
        // Measured as MF-9 measures (the least CPU time of each size over two rounds); the lower ratio would only help it pass.
        const u = await measureRatio(250, { patch: unbounded, make: shortParagraphs, rounds: 2 });
        closeWindow(u.window);
        t.diagnostic(`unbounded start: ${u.message}`);
        assert.ok(u.ratio >= LINEAR_RATIO, `an unbounded block start must fail the check: ${u.message}`);
    });

    test('MF-9-C: the check holds on a busy machine', TIMING_TEST_LIMIT, async (t) => {
        // Other processes keep every core busy (a CPU burner per core) for the whole measurement. The render's
        // batches then wait for their turns, which wall-clock time counts (on mbp it measured anywhere from 1.7x
        // to 4.9x like this) and this process's own CPU time does not.
        const stop = startBurners();
        let m: { ratio: number; message: string; window: Win };
        try {
            await new Promise((res) => setTimeout(res, 200));
            m = await linearCheck(400);
        } finally {
            stop();
        }
        closeWindow(m.window);
        t.diagnostic(`under load: ${m.message}`);
        assert.ok(m.ratio < LINEAR_RATIO, `under load: ${m.message}`);
    });
});
