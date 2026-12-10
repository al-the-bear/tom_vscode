/**
 * The closing step of a todo's Guide me (src/utils/guideMeClosing.ts, wired in questTodoPanel-handler.ts).
 *
 *   GM-1 the panel: the todo, then Mark it completed, Mark it in progress (not for a todo in progress already),
 *        Queue it (naming the template it queues with), Leave it as it is; a typed reply is a note
 *   GM-2 the reply read back: each choice, a typed note, nothing for Leave it as it is, a timeout or a refusal;
 *        the note appended to the todo's notes with the date
 *   GM-3 wiring: after a successful Guide me send (the user-action template, in the chat) the host asks — not after
 *        Send of another todo or a failed send; Queue it queues with the other todos' template
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { appendTodoNote, guideMeClosingAsk, interpretGuideMeReply } from '../guideMeClosing.js';
import { choiceAnswer, composeChoiceAnswers } from '../askChoices.js';

describe('Guide me: what now with the todo', () => {
    test('GMC-1: the panel', () => {
        const ask = guideMeClosingAsk({ id: 'vsc3_x', title: 'Rotate the key', status: 'not-started' }, 'Execute TODO');
        assert.equal(ask.title, 'Guide me: vsc3_x');
        assert.match(ask.questions[0], /^What now with todo vsc3_x — Rotate the key\?/);
        assert.match(ask.questions[0], /type a note to add to the todo/);
        assert.deepEqual(ask.choices.map((c) => c.label), ['Mark it completed', 'Mark it in progress', 'Queue it (Execute TODO)', 'Leave it as it is']);
        assert.ok(ask.choices.every((c) => c.kind === 'answer'));
        const going = guideMeClosingAsk({ id: 'vsc3_x', status: 'in-progress' }, 'Execute TODO');
        assert.deepEqual(going.choices.map((c) => c.id), ['complete', 'queue', 'leave'], 'in progress already');
    });

    test('GMC-2: the reply', () => {
        const ask = guideMeClosingAsk({ id: 't1', status: 'not-started' }, 'T');
        const click = (id: string) => choiceAnswer(ask.choices.find((c) => c.id === id)!);
        assert.deepEqual(interpretGuideMeReply(click('complete')), { kind: 'complete' });
        assert.deepEqual(interpretGuideMeReply(click('in-progress')), { kind: 'inProgress' });
        assert.deepEqual(interpretGuideMeReply(click('queue')), { kind: 'queue' });
        assert.equal(interpretGuideMeReply(click('leave')), undefined);
        assert.deepEqual(interpretGuideMeReply(' the key is rotated on bigbeast, mbp next '), { kind: 'note', text: 'the key is rotated on bigbeast, mbp next' });
        assert.equal(interpretGuideMeReply('No answer.', 'No answer.'), undefined, 'a timeout');
        assert.equal(interpretGuideMeReply('askUser error: an ask is pending'), undefined);
        // Sent with Send answers (vscimpb35): a choice, with the user's words beside it or not.
        const sent = (choiceId: string | undefined, text: string) =>
            composeChoiceAnswers(ask.questions, ask.choices, [{ ...(choiceId ? { choiceId } : {}), text }], '');
        assert.deepEqual(interpretGuideMeReply(sent('complete', 'rotated on both hosts')), { kind: 'complete', note: 'rotated on both hosts' });
        assert.deepEqual(interpretGuideMeReply(sent('queue', '')), { kind: 'queue' });
        assert.deepEqual(interpretGuideMeReply(sent('leave', 'later')), { kind: 'note', text: 'later' }, 'Leave it, with words: a note');
        assert.equal(interpretGuideMeReply(sent(undefined, '')), undefined);
        assert.equal(appendTodoNote(undefined, ' done half ', '2026-11-10'), '2026-11-10 (Guide me): done half');
        assert.equal(appendTodoNote('Earlier.\n', 'more', '2026-11-10'), 'Earlier.\n2026-11-10 (Guide me): more');
    });

    test('GMC-3: wiring', () => {
        const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'handlers', 'questTodoPanel-handler.ts'), 'utf8');
        assert.match(src, /\} else if \(outcome\.ok && use === 'userAction' && questId\) \{\s*await _guideMeClosing\(todo\.id, questId, sourceFile, instance\);/);
        assert.match(src, /const queueTpl = resolveTodoButtonTemplate\(anthropic\?\.todoButtonTemplates, anthropic\?\.userMessageTemplates, 'other'\);/);
        assert.match(src, /await _queueTodo\(todo, questId, sourceFile, queueTpl, instance\);/);
        assert.match(src, /\{ status: 'completed', completed_date: todayLocalDate\(\), \.\.\.noted \}/);
        assert.match(src, /const note = pick\.kind === 'note' \? pick\.text : pick\.note;/, 'the words beside a choice go into the notes too');
    });
});
