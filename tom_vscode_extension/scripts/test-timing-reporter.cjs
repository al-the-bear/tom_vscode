/**
 * A node:test reporter that writes the duration of every test, one JSON line each:
 *
 *   {"file": "out/utils/__tests__/x.test.js", "test": "RA-1: ...", "nesting": 0, "durationMs": 12.3, "status": "pass"}
 *
 * scripts/run-test-stages.cjs adds it to every `node --test` stage beside the
 * reporter that streams to the console (`--test-reporter=<this file>
 * --test-reporter-destination=out/test-timings/<stage>.jsonl`) and merges the
 * lines into out/test-timings.json. A file that cannot load is reported by
 * node:test as one failing test named after the file; a line without
 * `duration_ms` is written with `durationMs: null`.
 */
'use strict';

const path = require('path');

const EXT_ROOT = path.resolve(__dirname, '..');

/** The file of a test event, relative to the extension root with `/`. */
function relativeFile(file) {
    if (!file) { return null; }
    const rel = path.isAbsolute(file) ? path.relative(EXT_ROOT, file) : file;
    return rel.split(path.sep).join('/');
}

module.exports = async function* timingReporter(source) {
    for await (const event of source) {
        if (event.type !== 'test:pass' && event.type !== 'test:fail') { continue; }
        const data = event.data || {};
        const duration = data.details && typeof data.details.duration_ms === 'number' ? data.details.duration_ms : null;
        yield `${JSON.stringify({
            file: relativeFile(data.file),
            test: data.name,
            nesting: data.nesting || 0,
            durationMs: duration,
            status: event.type === 'test:pass' ? (data.skip ? 'skip' : 'pass') : 'fail',
        })}\n`;
    }
};
