/**
 * The machine's resource log (collab_execution 06_cex6, services/resourceLog.ts).
 *
 *   RLOG-1 appended as JSON lines, read back oldest first, filtered by repository, quest and kind
 *   RLOG-2 the cap: the last 5000 kept once the file grew past it (with slack)
 *   RLOG-3 never fails its caller; without a configured log nothing is written
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { RESOURCE_LOG_CAP, ResourceLog, configureResourceLog, logResource, resourceLog } from '../resourceLog';

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-resource-log-'));
after(() => { configureResourceLog(undefined); fs.rmSync(SANDBOX, { recursive: true, force: true }); });

describe('the resource log', () => {
    test('RLOG-1: entries and filters', () => {
        const log = new ResourceLog(path.join(SANDBOX, 'a', 'log.jsonl'));
        log.log({ at: '2026-12-11T09:00:00Z', kind: 'claim', repository: 'git://g/o/a', quest: 'q1', resources: ['git://g/o/a#x/'] });
        log.log({ at: '2026-12-11T09:01:00Z', kind: 'release', repository: 'git://g/o/a', quest: 'q1' });
        log.log({ at: '2026-12-11T09:02:00Z', kind: 'claim', repository: 'git://g/o/b', quest: 'q2' });
        assert.deepEqual(log.entries().map((e) => e.kind), ['claim', 'release', 'claim']);
        assert.equal(log.entries({ repository: 'git://g/o/a' }).length, 2);
        assert.equal(log.entries({ quest: 'q2' })[0].repository, 'git://g/o/b');
        assert.equal(log.entries({ kind: 'claim' }).length, 2);
    });

    test('RLOG-2: the cap', () => {
        assert.equal(RESOURCE_LOG_CAP, 5000);
        const log = new ResourceLog(path.join(SANDBOX, 'cap.jsonl'), 50, 10);
        for (let i = 0; i < 61; i++) { log.log({ at: `t${i}`, kind: 'claim', detail: String(i) }); }
        const kept = log.entries();
        assert.equal(kept.length, 50, 'cut back to the cap once past cap + slack');
        assert.deepEqual([kept[0].detail, kept.at(-1)?.detail], ['11', '60'], 'the newest kept');
    });

    test('RLOG-3: never fails; off without a log', () => {
        configureResourceLog(undefined);
        logResource({ kind: 'claim' });
        assert.equal(resourceLog(), undefined);
        const blocked = path.join(SANDBOX, 'blocked');
        fs.writeFileSync(blocked, 'a file where a folder should be');
        const log = new ResourceLog(path.join(blocked, 'log.jsonl'));
        assert.doesNotThrow(() => log.log({ at: 'x', kind: 'claim' }));
        configureResourceLog(path.join(SANDBOX, 'machine.jsonl'));
        logResource({ kind: 'freed', detail: 'by the user' });
        const [e] = resourceLog()!.entries();
        assert.equal(e.kind, 'freed');
        assert.match(e.at, /^\d{4}-\d{2}-\d{2}T/, 'the time filled in');
    });
});
