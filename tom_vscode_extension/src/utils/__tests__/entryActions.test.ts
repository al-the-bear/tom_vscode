/**
 * The one action set of the Q&A editor's entries (utils/entryActions.ts, utils/qaEntryActionSets.ts; qaactions1).
 *
 *   EA-1 every kind reads with its fields; what a kind needs is required (a command, a todo `<quest>/<id>`, a prompt,
 *        a record with its id); a bad id, label, kind or position is refused; a list: duplicates, more than eight
 *   EA-2 the records of suggestTodo / fileIntoGroup actions checked in their quest (the entry's by default); a tooltip
 *        per kind; the schema's kinds and places
 *   EA-3 the editor's own actions per entry kind: File into group on a suggestion, Queue todo on a decision, Send to
 *        quest master on every entry of a quest (none without one); its prompt quotes the entry
 *   EA-4 the action set per entry: an answer's stored actions and an open question's, then the editor's own, with the
 *        entry's quest, run and filed_by; a decision; a suggestion's own; an answer's suggested todo
 *   EA-5 the Needs-attention store reads the whole set (its parser is the shared one)
 *   EA-6 a decision keeps its actions through every read and write (normaliseTodoDecisions, setDecisionText); a list
 *        that does not read is named by decisionActionsError; an entry with nothing to answer refuses `answer`
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    BUILT_IN_ACTION_PREFIX, ENTRY_ACTIONS_SCHEMA, ENTRY_ACTION_KINDS, QUEUE_PLACES, builtInEntryActions, entryActionDetail, entryActionRecordProblems,
    parseEntryAction, parseEntryActions, questMasterPrompt,
} from '../entryActions';
import { answerSuggestionActionSet, decisionEntryActionSet, questionEntryActionSet, suggestionEntryActionSet } from '../qaEntryActionSets';
import { parseAttentionAction } from '../../services/attentionStore';
import { decisionActionsError, normaliseTodoDecisions, setDecisionText } from '../todoDecisions';
import type { QaDecisionTodo, QaQuestionEntry } from '../qaView';
import type { UserAnswer } from '../userAnswers';

const RECORD = { id: 'x1_alql-follow', title: 'Follow', description: 'Do it.\n\nDONE WHEN: done.' };

describe('the entry actions (qaactions1)', () => {
    test('EA-1: every kind; what each needs; refusals', () => {
        const ok: Array<Record<string, unknown>> = [
            { id: 'a', label: 'Add', kind: 'suggestTodo', record: RECORD, quest: 'q2', file: 'todos.q2.todo.yaml' },
            { id: 'b', label: 'Group', kind: 'fileIntoGroup', record: RECORD, group: 'g1' },
            { id: 'c', label: 'Queue', kind: 'queueTodo', todo: 'q1/t1', run: 'r1', position: 'next' },
            { id: 'd', label: 'Prompt', kind: 'sendPrompt', prompt: 'go', quest: 'q2', run: 'r2', position: 'top' },
            { id: 'e', label: 'Master', kind: 'sendToQuestMaster', prompt: 'look', quest: 'q2' },
            { id: 'f', label: 'Yes', kind: 'answer' },
            { id: 'g', label: 'Run', kind: 'run', command: 'make', cwd: '/w', shell: '/bin/zsh' },
            { id: 'h', label: 'Copy', kind: 'copy', command: 'make' },
        ];
        for (const raw of ok) {
            const r = parseEntryAction(raw);
            assert.ok('action' in r, `${String(raw.kind)}: ${JSON.stringify(r)}`);
            assert.deepEqual(r.action, raw, `${String(raw.kind)} keeps its fields`);
        }
        assert.deepEqual(ok.map((a) => a.kind), [...ENTRY_ACTION_KINDS], 'one of each kind, in the documented order');
        const refused: Array<[Record<string, unknown>, RegExp]> = [
            [{ id: 'dismiss', label: 'x', kind: 'answer' }, /not 'dismiss'/],
            [{ id: 'a b', label: 'x', kind: 'answer' }, /letters, digits/],
            [{ id: 'a', kind: 'answer' }, /`label` is required/],
            [{ id: 'a', label: 'x', kind: 'reboot' }, /`kind` is one of suggestTodo/],
            [{ id: 'a', label: 'x', kind: 'run' }, /needs `command`/],
            [{ id: 'a', label: 'x', kind: 'queueTodo', todo: 't1' }, /<quest>\/<todo id>/],
            [{ id: 'a', label: 'x', kind: 'sendPrompt' }, /needs `prompt`/],
            [{ id: 'a', label: 'x', kind: 'sendToQuestMaster', quest: 'q' }, /needs `prompt`/],
            [{ id: 'a', label: 'x', kind: 'suggestTodo' }, /needs `record`/],
            [{ id: 'a', label: 'x', kind: 'fileIntoGroup', record: { title: 'no id' } }, /needs `record`/],
            [{ id: 'a', label: 'x', kind: 'queueTodo', todo: 'q/t', position: 'middle' }, /`position` is one of end, top, next/],
        ];
        for (const [raw, error] of refused) {
            const r = parseEntryAction(raw);
            assert.ok('error' in r, JSON.stringify(raw));
            assert.match(r.error, error);
        }
        assert.deepEqual(parseEntryActions(undefined), { actions: [] });
        assert.match((parseEntryActions({}) as { error: string }).error, /a list/);
        assert.match((parseEntryActions([{ id: 'a', label: 'x', kind: 'answer' }, { id: 'a', label: 'y', kind: 'answer' }]) as { error: string }).error, /action id a twice/);
        assert.match((parseEntryActions(Array.from({ length: 9 }, (_, i) => ({ id: `a${i}`, label: 'x', kind: 'answer' }))) as { error: string }).error, /at most 8/);
    });

    test('EA-2: records checked in their quest; tooltips; the schema', () => {
        const actions = [
            { id: 'a', label: 'Add', kind: 'suggestTodo' as const, record: RECORD },
            { id: 'b', label: 'Group', kind: 'fileIntoGroup' as const, record: { ...RECORD, id: 'bad' }, quest: 'q2' },
            { id: 'c', label: 'Copy', kind: 'copy' as const, command: 'x' },
        ];
        const seen: string[] = [];
        const problems = entryActionRecordProblems(actions, 'q1', (quest, record) => { seen.push(`${quest}/${String(record.id)}`); return record.id === 'bad' ? 'the id is refused' : undefined; });
        assert.deepEqual(seen, ['q1/x1_alql-follow', 'q2/bad'], 'the entry\'s quest by default, the action\'s own when it names one');
        assert.deepEqual(problems, ['action b (bad): the id is refused']);
        assert.deepEqual(entryActionRecordProblems([actions[0]], '', () => undefined), ['action a: no quest: name it in `quest`']);
        assert.match(entryActionDetail({ id: 'c', label: 'Q', kind: 'queueTodo', todo: 'q1/t1', position: 'top' }) ?? '', /Queues the todo q1\/t1 \(at the top of the queue\): asks the quest, run and session/);
        assert.match(entryActionDetail({ id: 'm', label: 'M', kind: 'sendToQuestMaster', prompt: 'p', quest: 'q2' }) ?? '', /quest master of q2/);
        assert.match(entryActionDetail({ id: 'g', label: 'G', kind: 'fileIntoGroup', record: RECORD }) ?? '', /a group todo you pick/);
        assert.deepEqual(ENTRY_ACTIONS_SCHEMA.items.properties.kind.enum, [...ENTRY_ACTION_KINDS]);
        assert.deepEqual(ENTRY_ACTIONS_SCHEMA.items.properties.position.enum, [...QUEUE_PLACES]);
        assert.deepEqual([...QUEUE_PLACES], ['end', 'top', 'next']);
    });

    test('EA-3: the editor\'s own actions per entry kind', () => {
        const ids = (a: ReturnType<typeof builtInEntryActions>): string[] => a.map((x) => `${x.id}:${x.kind}`);
        assert.deepEqual(ids(builtInEntryActions({ entry: 'suggested', quest: 'q1', title: 'T', record: RECORD })),
            ['builtin-fileIntoGroup:fileIntoGroup', 'builtin-questMaster:sendToQuestMaster']);
        assert.deepEqual(ids(builtInEntryActions({ entry: 'decision', quest: 'q1', todo: 't1', title: 'T' })),
            ['builtin-queueTodo:queueTodo', 'builtin-questMaster:sendToQuestMaster']);
        assert.deepEqual(ids(builtInEntryActions({ entry: 'answer', quest: 'q1', title: 'T' })), ['builtin-questMaster:sendToQuestMaster']);
        assert.deepEqual(ids(builtInEntryActions({ entry: 'attention', title: 'T' })), ['builtin-createTodo:suggestTodo'], 'no quest: Create todo (in the window\'s quest), nothing to send to');
        assert.deepEqual(ids(builtInEntryActions({ entry: 'attention', quest: 'q1', title: 'T' })), ['builtin-createTodo:suggestTodo', 'builtin-questMaster:sendToQuestMaster']);
        assert.deepEqual(builtInEntryActions({ entry: 'question', quest: 'default', title: 'T' }), []);
        const decision = builtInEntryActions({ entry: 'decision', quest: 'q1', todo: 't1', title: 'T' });
        assert.equal(decision[0].todo, 'q1/t1');
        assert.ok(decision.every((a) => a.id.startsWith(BUILT_IN_ACTION_PREFIX)));
        assert.equal(decision[1].quest, 'q1');
        assert.equal(questMasterPrompt({ entry: 'answer', quest: 'q1', todo: 't1', title: 'Why slow?', text: 'Because.\nReally.' }),
            'The user forwards an answer from the Q&A editor to you, the quest master of q1: take it up.\n\n**Why slow?** (todo t1)\n\n> Because.\n> Really.');
    });

    test('EA-4: the action set per entry', () => {
        const stored = {
            id: 'ans1', at: '', windowId: 'w', quest: 'q1', run: 'r3', title: 'Why?', answer: 'Because.', suggestedPrompts: [],
            suggestedTodos: [{ quest: 'q2', todo: RECORD }], read: false, filedBy: { quest: 'q1', run: 'r3' },
            actions: [{ id: 'go', label: 'Go', kind: 'sendPrompt', prompt: 'go' }],
        } as unknown as UserAnswer;
        const answer = questionEntryActionSet({ key: 'q1|g-1', item: { id: 'g-1', kind: 'answerGiven', time: '', host: 'h', quest: 'q1' }, stored } as QaQuestionEntry);
        assert.deepEqual(answer.actions.map((a) => a.id), ['go', 'builtin-questMaster']);
        assert.deepEqual(answer.ctx, { quest: 'q1', run: 'r3', filedBy: { quest: 'q1', run: 'r3' } });
        assert.match(answer.actions[1].prompt ?? '', /> Because\./);
        const live = questionEntryActionSet({
            key: 'q2|q-ask1', item: { id: 'q-ask1', kind: 'question', time: '', host: 'h', quest: 'q2', run: 'r1', questions: ['Go?'] },
            live: { windowId: 'w', id: 'ask1', kind: 'question', title: 'Go?', quest: 'q2', run: 'r1', createdAt: 0, data: { actions: [{ id: 'yes', label: 'Yes', kind: 'answer' }, { id: 'bad' }] } },
        } as QaQuestionEntry);
        assert.deepEqual(live.actions.map((a) => a.id), ['builtin-questMaster'], 'an open question\'s list that does not read is left out whole');
        const live2 = questionEntryActionSet({
            key: 'q2|q-ask2', item: { id: 'q-ask2', kind: 'question', time: '', host: 'h', quest: 'q2', run: 'r1', questions: ['Go?'] },
            live: { windowId: 'w', id: 'ask2', kind: 'question', title: 'Go?', quest: 'q2', run: 'r1', createdAt: 0, data: { actions: [{ id: 'yes', label: 'Yes', kind: 'answer' }] } },
        } as QaQuestionEntry);
        assert.deepEqual(live2.actions.map((a) => `${a.id}:${a.kind}`), ['yes:answer', 'builtin-questMaster:sendToQuestMaster']);
        assert.deepEqual(live2.ctx, { quest: 'q2', run: 'r1' });
        const decision = decisionEntryActionSet({
            key: 'q1|t1', quest: 'q1', todoId: 't1', title: 'Pick', status: 'decision-needed', isGroup: false, descriptionSummary: 'Pick one.',
            decisions: [{ index: 0, summary: 'Which way', decision: '' }], waiting: true, editable: true, time: '',
        } as unknown as QaDecisionTodo);
        assert.deepEqual(decision.actions.map((a) => a.id), ['builtin-queueTodo', 'builtin-questMaster']);
        assert.match(decision.actions[1].prompt ?? '', /> - Which way/);
        const suggestion = suggestionEntryActionSet({ quest: 'q1', todo: RECORD, filedBy: { quest: 'q3' }, actions: [{ id: 'm', label: 'M', kind: 'sendToQuestMaster', prompt: 'p', quest: 'q3' }] });
        assert.deepEqual(suggestion.actions.map((a) => a.id), ['m', 'builtin-fileIntoGroup', 'builtin-questMaster']);
        assert.deepEqual(suggestion.actions[1].record, RECORD);
        assert.deepEqual(suggestion.ctx, { quest: 'q1', filedBy: { quest: 'q3' } });
        const fromAnswer = answerSuggestionActionSet(stored, 0)!;
        assert.deepEqual(fromAnswer.ctx, { quest: 'q2', filedBy: { quest: 'q1', run: 'r3' }, run: 'r3' });
        assert.equal(fromAnswer.actions[0].quest, 'q2');
        assert.equal(answerSuggestionActionSet(stored, 5), undefined);
    });

    test('EA-5: the Needs-attention store reads the whole set', () => {
        for (const kind of ENTRY_ACTION_KINDS) {
            const raw = { id: 'a', label: 'x', kind, command: 'c', todo: 'q/t', prompt: 'p', record: RECORD };
            assert.ok('action' in parseAttentionAction(raw), kind);
        }
    });

    test('EA-6: a decision keeps its actions; refusals', () => {
        const raw = [{ summary: 'Which way', decision_needed: 'Which? (a) left (b) right', actions: [{ id: 'l', label: 'Left', kind: 'answer' }, { id: 'q', label: 'Ask', kind: 'sendToQuestMaster', prompt: 'p' }] }];
        const read = normaliseTodoDecisions(raw)!;
        assert.deepEqual(read[0].actions?.map((a) => a.id), ['l', 'q']);
        const answered = setDecisionText(raw, 0, '(a) Left')!;
        assert.equal(answered[0].decision, '(a) Left');
        assert.deepEqual(answered[0].actions?.map((a) => a.id), ['l', 'q'], 'writing the answer keeps them');
        assert.equal(normaliseTodoDecisions([{ summary: 'x', actions: [{ id: 'a' }] }])![0].actions, undefined, 'a list that does not read is left out');
        assert.equal(decisionActionsError(raw), undefined);
        assert.match(decisionActionsError([{ summary: 'x' }, { summary: 'y', actions: [{ id: 'a', label: 'A', kind: 'reboot' }] }]) ?? '', /^decisions\[1\]\.actions: action a: `kind` is one of/);
        assert.match((parseEntryActions([{ id: 'y', label: 'Yes', kind: 'answer' }], { answerable: false }) as { error: string }).error, /nothing to answer/);
        assert.ok('actions' in parseEntryActions([{ id: 'y', label: 'Yes', kind: 'answer' }]));
    });
});

