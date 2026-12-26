/**
 * The tail of a command's output (src/utils/outputTail.ts).
 *
 *   OT-1 the last lines: split on `\n`, `\r\n` (also across chunks), a bare `\r` starting the line again; at most
 *        `maxLines` kept; the unfinished line included
 *   OT-2 a cut line: longer than `maxLineLength` it ends with `…`
 *   OT-3 control sequences removed: colours, cursor moves, OSC titles (BEL and ST), an escape split between chunks,
 *        other control characters; the tab kept
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { OutputTail, cutLine, stripControlSequences } from '../outputTail.js';

describe('the output tail', () => {
    test('OT-1: the last lines', () => {
        const t = new OutputTail(3, 100);
        t.push('one\ntwo\r');
        t.push('\nthree\nfour');
        assert.deepEqual(t.last(), ['two', 'three', 'four'], 'the last three, the unfinished one included');
        t.push(' and more\n');
        assert.deepEqual(t.last(), ['two', 'three', 'four and more']);
        t.push('progress 10%\rprogress 100%\n');
        assert.deepEqual(t.last(2), ['four and more', 'progress 100%'], 'a bare \\r starts the line again');
        t.push('a\r');
        t.push('b\n');
        assert.equal(t.last(1)[0], 'b', 'a \\r at a chunk end followed by text');
        assert.equal(t.text(2), 'progress 100%\nb');
        assert.deepEqual(new OutputTail().last(), []);
    });

    test('OT-2: a cut line', () => {
        assert.equal(cutLine('abcdef', 4), 'abc…');
        assert.equal(cutLine('abc', 4), 'abc');
        const t = new OutputTail(10, 5);
        t.push('1234567890\n');
        assert.deepEqual(t.last(), ['1234…']);
    });

    test('OT-3: control sequences removed', () => {
        assert.equal(stripControlSequences('\x1b[31mred\x1b[0m \x1b[2K\x1b[1Gdone'), 'red done');
        assert.equal(stripControlSequences('\x1b]0;title\x07x\x1b]633;A\x1b\\y'), 'xy', 'OSC with BEL and with ST (shell integration marks)');
        assert.equal(stripControlSequences('a\x08b\x00c\td'), 'abc\td', 'control characters gone, the tab kept');
        const t = new OutputTail();
        t.push('ok \x1b[3');
        t.push('2mgreen\x1b[0m\n');
        assert.deepEqual(t.last(), ['ok green'], 'an escape split between chunks');
    });
});
