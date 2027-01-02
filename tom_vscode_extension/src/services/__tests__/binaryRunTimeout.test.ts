/**
 * A binary run that times out ends within its timeout and the kill grace, also when the binary left a child behind
 * that holds its stdout and stderr open (services/dartBinariesStatus.ts; testflake1: CT-12 waited 20 minutes on a run
 * whose pipes never closed, with no child process of its own left).
 *
 *   BRT-1 runBinaryFile: rejected with BinaryRunTimedOut well before the left-behind child ends
 *   BRT-2 runBinaryFileStreaming: the same
 *   BRT-3 a run that ends in time still answers its exit code and both streams
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { BinaryRunTimedOut, runBinaryFile, runBinaryFileStreaming } from '../dartBinariesStatus.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binary-run-timeout-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A script that starts a child holding its stdout and stderr for `seconds`, then waits as long itself. */
function leavesChildBehind(seconds: number): string {
    const file = path.join(dir, `left-${seconds}.sh`);
    fs.writeFileSync(file, `#!/bin/sh\nsleep ${seconds} &\nsleep ${seconds}\n`, { mode: 0o755 });
    return file;
}

const posix = process.platform !== 'win32';

describe('a timed-out binary run', { skip: posix ? false : 'needs /bin/sh' }, () => {
    test('BRT-1: runBinaryFile ends although a child holds its pipes', async () => {
        const started = Date.now();
        await assert.rejects(runBinaryFile(leavesChildBehind(40), [], 'left', { timeoutMs: 300 }), (e: unknown) => e instanceof BinaryRunTimedOut);
        assert.ok(Date.now() - started < 15_000, `ended after ${Date.now() - started} ms`);
    });

    test('BRT-2: runBinaryFileStreaming the same', async () => {
        const started = Date.now();
        await assert.rejects(runBinaryFileStreaming(leavesChildBehind(41), [], 'left', { timeoutMs: 300 }), (e: unknown) => e instanceof BinaryRunTimedOut);
        assert.ok(Date.now() - started < 20_000, `ended after ${Date.now() - started} ms`);
    });

    test('BRT-3: a run in time answers as before', async () => {
        const file = path.join(dir, 'ok.sh');
        fs.writeFileSync(file, '#!/bin/sh\necho out\necho err >&2\nexit 3\n', { mode: 0o755 });
        assert.deepEqual(await runBinaryFile(file, [], 'ok', { timeoutMs: 10_000 }), { exitCode: 3, stdout: 'out\n', stderr: 'err\n' });
        assert.deepEqual(await runBinaryFileStreaming(file, [], 'ok', { timeoutMs: 10_000 }), { exitCode: 3, stdout: 'out\n', stderr: 'err\n' });
    });
});
