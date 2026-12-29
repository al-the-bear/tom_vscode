/**
 * The live channel's frames (src/utils/remoteFrames.ts).
 *
 *   RFR-1 every page frame parsed (open with and without resume, msg, reply); refused: unknown `t`, another version,
 *         not JSON, too large, missing fields
 *   RFR-2 master frames encoded with their version; one above 8 MB not encoded
 *   RFR-3 `seq` and the replay buffer: a resume inside the buffer gets what it missed, nothing missed answers [], a
 *         gap larger than the buffer and a `lastSeq` ahead answer undefined
 *   RFR-4 (rmcfollow2) a page's `log` frame: its level (error, else info), its text with whitespace folded and cut at
 *         MAX_PAGE_LOG_CHARS; no text refused
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { MAX_PAGE_FRAME_BYTES, MAX_PAGE_LOG_CHARS, MAX_POST_BYTES, REPLAY_KEEP, ReplayBuffer, encodeFrame, parsePageFrame } from '../remoteFrames.js';

describe('the live channel frames', () => {
    test('RFR-1: page frames', () => {
        assert.deepEqual(parsePageFrame(JSON.stringify({ v: 1, t: 'open', page: { windowId: 'w1', panelId: 'qaPanel', params: { tab: 'questions', n: 3 } } })),
            { ok: true, frame: { t: 'open', page: { windowId: 'w1', panelId: 'qaPanel', params: { tab: 'questions' } } } });
        assert.deepEqual(parsePageFrame(JSON.stringify({ t: 'open', page: { windowId: 'all', panelId: 'p' }, resume: { sessionId: 's1', lastSeq: 7 } })),
            { ok: true, frame: { t: 'open', page: { windowId: 'all', panelId: 'p', params: {} }, resume: { sessionId: 's1', lastSeq: 7 } } });
        assert.deepEqual(parsePageFrame(JSON.stringify({ t: 'msg', seq: 1, message: { type: 'ready' } })), { ok: true, frame: { t: 'msg', seq: 1, message: { type: 'ready' } } });
        assert.deepEqual(parsePageFrame(JSON.stringify({ t: 'reply', askId: 'a1', value: { index: 2 } })), { ok: true, frame: { t: 'reply', askId: 'a1', value: { index: 2 } } });
        const refused: Array<[string, RegExp]> = [
            [JSON.stringify({ t: 'shout' }), /unknown frame "shout"/],
            [JSON.stringify({ v: 2, t: 'msg', seq: 1, message: { type: 'x' } }), /frame version 2/],
            ['{not json', /not JSON/],
            ['[1]', /not an object/],
            [JSON.stringify({ t: 'open', page: { windowId: '../x', panelId: 'p' } }), /open: a page/],
            [JSON.stringify({ t: 'open', page: { windowId: 'w', panelId: 'p' }, resume: { sessionId: 's' } }), /resume needs/],
            [JSON.stringify({ t: 'msg', seq: 0, message: { type: 'x' } }), /seq must be/],
            [JSON.stringify({ t: 'msg', seq: 1, message: { text: 'no type' } }), /a message with a type/],
            [JSON.stringify({ t: 'reply' }), /askId is needed/],
            [JSON.stringify({ t: 'msg', seq: 1, message: { type: 'x', blob: 'y'.repeat(MAX_PAGE_FRAME_BYTES) } }), /a frame above 1 MB/],
        ];
        for (const [text, error] of refused) {
            const r = parsePageFrame(text);
            assert.equal(r.ok, false, text.slice(0, 60));
            assert.match(!r.ok ? r.error : '', error);
        }
    });

    test('RFR-2: master frames', () => {
        assert.deepEqual(JSON.parse(encodeFrame({ t: 'post', seq: 3, message: { type: 'state' } })!), { v: 1, t: 'post', seq: 3, message: { type: 'state' } });
        assert.deepEqual(JSON.parse(encodeFrame({ t: 'result', ref: 5, ok: false, state: 'notTaken', text: 'not taken' })!), { v: 1, t: 'result', ref: 5, ok: false, state: 'notTaken', text: 'not taken' });
        assert.equal(encodeFrame({ t: 'post', seq: 1, message: 'x'.repeat(MAX_POST_BYTES) }), undefined, 'too large');
    });

    test('RFR-3: seq and the replay buffer', () => {
        const b = new ReplayBuffer(3);
        assert.equal(b.lastSeq, 0);
        assert.deepEqual(b.since(0), []);
        assert.equal(b.push('a'), 1);
        assert.equal(b.push('b'), 2);
        assert.deepEqual(b.since(0), [{ seq: 1, message: 'a' }, { seq: 2, message: 'b' }]);
        assert.deepEqual(b.since(2), [], 'nothing missed');
        b.push('c');
        b.push('d');
        b.push('e');
        assert.deepEqual(b.since(2), [{ seq: 3, message: 'c' }, { seq: 4, message: 'd' }, { seq: 5, message: 'e' }]);
        assert.equal(b.since(1), undefined, 'seq 2 is no longer kept: a gap');
        assert.equal(b.since(9), undefined, 'ahead of the buffer');
        assert.equal(b.since(-1), undefined);
        assert.equal(REPLAY_KEEP, 200);
    });

    test('RFR-4: the log frame', () => {
        assert.deepEqual(parsePageFrame(JSON.stringify({ v: 1, t: 'log', level: 'error', text: 'script error:\n  x is undefined' })),
            { ok: true, frame: { t: 'log', level: 'error', text: 'script error: x is undefined' } });
        assert.deepEqual(parsePageFrame(JSON.stringify({ t: 'log', level: 'shout', text: 'tap' })), { ok: true, frame: { t: 'log', level: 'info', text: 'tap' } });
        const long = parsePageFrame(JSON.stringify({ t: 'log', text: 'y'.repeat(MAX_PAGE_LOG_CHARS + 50) }));
        assert.equal(long.ok && long.frame.t === 'log' ? long.frame.text.length : 0, MAX_PAGE_LOG_CHARS);
        const none = parsePageFrame(JSON.stringify({ t: 'log', text: '  ' }));
        assert.match(!none.ok ? none.error : '', /log: a text is needed/);
    });
});
