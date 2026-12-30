/**
 * Loaded into the test processes by every `test:*` script (`--require ./scripts/test-preload.cjs`).
 *
 * node:test runs each test file in a process of its own, and that process ends only when nothing is left pending.
 * A jsdom window a test leaves open keeps its page scripts' timers running (the Markdown Browser's busy fallback
 * is 20 s), so such a file's process lived on long after its last test. This closes every jsdom window once the
 * file's tests and hooks are done (a root `after` hook), which clears the windows' timers; the process then ends
 * by itself and reports everything.
 *
 * Not `--test-force-exit`: that ends the process while its last results may still be on their way to the parent
 * runner, and a run then reported fewer tests than it ran (todoArchive.test.js: 35, 43 or 44 of 47 in 3 of 10 runs).
 *
 * jsdom is wrapped when the test file loads it, so a file that does not use jsdom does not pay for loading it. In
 * the parent runner process (which loads this module too) nothing is done.
 */
'use strict';

if (String(process.env.NODE_TEST_CONTEXT || '').startsWith('child')) {
    const moduleApi = require('module');
    const { after } = require('node:test');
    /** Every jsdom instance made in this process. */
    const open = new Set();
    const wrapped = new WeakSet();

    const originalLoad = moduleApi._load;
    moduleApi._load = function load(request) {
        const exported = originalLoad.apply(this, arguments);
        if (request === 'jsdom' && exported && typeof exported.JSDOM === 'function' && !wrapped.has(exported)) {
            const originalJsdom = exported.JSDOM;
            class TrackedJSDOM extends originalJsdom {
                constructor(...args) {
                    super(...args);
                    open.add(this);
                }
            }
            exported.JSDOM = TrackedJSDOM;
            wrapped.add(exported);
        }
        return exported;
    };

    after(() => {
        for (const dom of open) {
            try { dom.window.close(); } catch { /* closed already */ }
        }
        open.clear();
    });
}
