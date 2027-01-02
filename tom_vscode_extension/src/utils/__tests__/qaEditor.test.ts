/**
 * The Q&A editor's model (vscimpb186): src/utils/qaView.ts (the entries of the Questions and Answers tabs, the
 * open asks, the trail, the order, the search, the All quests scope), src/services/qaLiveAsks.ts (the asks open in
 * every window) and src/services/qaPageData.ts trailItem (a trail record as a journal item).
 *
 *   QE-1 the tabs: an answer given is an Answers entry, a question or a process decision a Questions entry; the tab
 *        names and the marker's per-tab times (Answers too); unknown tabs are Questions
 *   QE-2 the entries: an open ask joins the question its journal wrote when asked (key `<quest>|q-<id>`), else it is
 *        listed as it is; the trail gives each entry its todo and adds records no journal holds (an answer once,
 *        whether by journal or trail); a stored answer's filed_by todo; quests outside the filter left out
 *   QE-3 the order: open asks first (Questions), unread answers first (Answers), each part newest first; the search
 *        in titles, texts, answers, quest, run and todo, any case
 *   QE-4 the scopes: All quests is every quest; the filter keeps `all`
 *   QE-5 the asks open in the windows: this window's questions, pickers, MD Browser asks, tool approvals and plan
 *        proposals and its QuickPicks; another window's under the quest its live state names (a gone window and
 *        stand-ins left out)
 *   QE-6 a trail record as a journal item: a question with its answer as the reply, an answer with its text
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
    QA_TABS, trailItem, isOpenEntry, markShown, normaliseQaFilter, normaliseQaMarker, normaliseQaTab, questionEntries, questsOfFilter, tabEntries, tabOfEntry,
    type QaLiveAsk, type QaTrailInfo,
} from '../qaView.js';
import type { QaItem } from '../qaJournalBlocks.js';
import type { UserAnswer } from '../userAnswers.js';
import { collectLiveAsks } from '../../services/qaLiveAsks.js';

const item = (over: Partial<QaItem> & Pick<QaItem, 'id' | 'kind'>): QaItem => ({ time: '2026-11-30T10:00:00Z', host: 'mbp', quest: 'q1', ...over });
const answer = (id: string, over: Partial<UserAnswer> = {}): UserAnswer => ({
    id, at: '2026-11-30T12:00:00Z', windowId: 'w', quest: 'q1', run: 'default', title: `Answer ${id}`, answer: 'a', suggestedPrompts: [], suggestedTodos: [], read: true, ...over,
});
const live = (over: Partial<QaLiveAsk> & Pick<QaLiveAsk, 'id'>): QaLiveAsk => ({
    windowId: 'w2', kind: 'question', title: `Ask ${over.id}`, quest: 'q1', run: 'r1', createdAt: Date.parse('2026-11-30T08:00:00Z'), data: { questions: ['Ship it?'] }, ...over,
});

describe('the Q&A editor\'s model', () => {
    test('QAED-1: the tabs', () => {
        assert.deepEqual(QA_TABS, ['questions', 'answers', 'decisions', 'suggested', 'attention', 'naArchive', 'todoArchive']);
        assert.equal(normaliseQaTab('answers'), 'answers');
        assert.equal(normaliseQaTab('suggested'), 'suggested', 'the Suggested todos tab (sugtodos1)');
        assert.equal(normaliseQaTab('attention'), 'attention', 'the Needs attention tab (needattn1)');
        assert.deepEqual([normaliseQaTab('naArchive'), normaliseQaTab('todoArchive')], ['naArchive', 'todoArchive'], 'the archives (relevt2)');
        assert.equal(normaliseQaTab('x'), 'questions');
        const [q, g, d] = questionEntries([item({ id: 'q-1', kind: 'question' }), item({ id: 'g-1', kind: 'answerGiven', answerId: 'a1' }), item({ id: 'd-1', kind: 'decision' })], [], ['q1'], 'mbp');
        assert.deepEqual([q, g, d].map((e) => [e.item.id, tabOfEntry(e)]).sort(), [['d-1', 'questions'], ['g-1', 'answers'], ['q-1', 'questions']]);
        const marker = markShown({}, [g], 'answers');
        assert.equal(typeof marker.q1.answers, 'number');
        assert.deepEqual(normaliseQaMarker({ q1: { answers: 5, questions: 3, other: 1 } }), { q1: { questions: 3, answers: 5 } });
    });

    test('QAED-2: the entries', () => {
        const items = [
            item({ id: 'q-a1', kind: 'question', title: 'Asked, open', time: '2026-11-30T08:00:00Z' }),
            item({ id: 'g-1', kind: 'answerGiven', answerId: 'ans1', title: 'Given' }),
            item({ id: 'q-x', kind: 'question', quest: 'other' }),
        ];
        const trail: QaTrailInfo[] = [
            { id: 'q-a1', quest: 'q1', kind: 'question', todo: 'abc1_akya-one' },
            { id: 'q-t1', quest: 'q1', kind: 'question', todo: 'abc2_akya-two', item: item({ id: 'q-t1', kind: 'question', title: 'Only in the trail', time: '2026-11-29T10:00:00Z' }) },
            { id: 'g-1', quest: 'q1', kind: 'answer', todo: 'abc3_akya-three', item: item({ id: 'g-1', kind: 'answerGiven', answerId: 'ans1' }) },
        ];
        const entries = questionEntries(items, [answer('ans1', { filedBy: { todo: 'ignored-trail-wins' } }), answer('ans2', { filedBy: { todo: 'abc4_akya-four' } })], ['q1'],
            'mbp', { live: [live({ id: 'a1' }), live({ id: 'p9', kind: 'picker', title: 'Only live' }), live({ id: 'z', quest: 'other' })], trail });
        const byKey = new Map(entries.map((e) => [e.key, e]));
        assert.equal(byKey.get('q1|q-a1')!.live?.id, 'a1', 'the open ask joins the question asked');
        assert.equal(byKey.get('q1|q-a1')!.todo, 'abc1_akya-one', 'the trail\'s todo');
        assert.equal(byKey.get('q1|q-p9')!.item.title, 'Only live');
        assert.equal(byKey.get('q1|q-p9')!.item.tool, 'tomAi_askUserPicker');
        assert.ok(isOpenEntry(byKey.get('q1|q-p9')!));
        assert.equal(byKey.get('q1|q-t1')!.todo, 'abc2_akya-two', 'a trail record no journal holds');
        assert.equal(entries.filter((e) => e.item.answerId === 'ans1').length, 1, 'an answer once, by journal or trail');
        assert.equal(byKey.get('q1|g-1')!.todo, 'abc3_akya-three');
        assert.equal(byKey.get('q1|store-ans2')!.todo, 'abc4_akya-four', 'a stored answer\'s filed_by todo');
        assert.ok(!entries.some((e) => e.item.quest === 'other' || e.live?.quest === 'other'), 'outside the filter');
    });

    test('QAED-3: the order and the search', () => {
        const entries = questionEntries([
            item({ id: 'q-old', kind: 'question', title: 'Old open', time: '2026-11-28T10:00:00Z' }),
            item({ id: 'q-new', kind: 'question', title: 'New answered', time: '2026-11-30T10:00:00Z', reply: { id: 'r', time: '2026-11-30T10:01:00Z', host: 'mbp', text: 'Left please' } }),
            item({ id: 'd-1', kind: 'decision', title: 'Reset Run', time: '2026-11-29T10:00:00Z', run: 'chg9' }),
        ], [answer('read', { at: '2026-11-30T12:00:00Z' }), answer('unread', { at: '2026-11-29T12:00:00Z', read: false })], ['q1'], 'mbp', { live: [live({ id: 'old' })] });
        assert.deepEqual(tabEntries(entries, 'questions').map((e) => e.item.title), ['Old open', 'New answered', 'Reset Run'], 'open first, then newest');
        assert.deepEqual(tabEntries(entries, 'answers').map((e) => e.item.answerId), ['unread', 'read'], 'unread first');
        assert.deepEqual(tabEntries(entries, 'questions', 'LEFT').map((e) => e.item.title), ['New answered'], 'in the answer, any case');
        assert.deepEqual(tabEntries(entries, 'questions', 'chg9').map((e) => e.item.title), ['Reset Run'], 'the run');
        assert.deepEqual(tabEntries(entries, 'questions', 'nothing like it'), []);
    });

    test('QAED-4: the scopes', () => {
        assert.deepEqual(normaliseQaFilter({ scope: 'all' }), { scope: 'all', selected: [] });
        assert.deepEqual(questsOfFilter({ scope: 'all', selected: [] }, 'q1', ['q1'], ['q1', 'q2', 'q3']), ['q1', 'q2', 'q3']);
    });

    test('QAED-5: the asks open in the windows', () => {
        const view = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({ id, kind, run: 'r1', createdAt: 1, title: id, data: {}, ...extra }) as never;
        const asks = collectLiveAsks({
            me: { windowId: 'me', quest: 'q1' },
            ownViews: () => [view('q1', 'question'), view('md1', 'mdBrowser'), view('ap1', 'approval'), view('pl1', 'plan'), view('stand', 'question', { proxyOf: { windowId: 'w2', id: 'x' } })],
            ownPickers: () => [{ id: 'qp1', run: 'r1', createdAt: 2, title: 'Pick', items: [{ label: 'A' }], canPickMany: false, answer: () => undefined }],
            otherWindows: () => [{ windowId: 'w2', interactions: [view('q2', 'question', { session: 's@r1' })] }, { windowId: 'gone', interactions: [view('q3', 'question')] }, { windowId: 'me', interactions: [view('dup', 'question')] }],
            questOf: (w) => (w === 'w2' ? 'tom_forge' : undefined),
        });
        assert.deepEqual(asks.map((a) => [a.windowId, a.id, a.kind, a.quest]), [
            ['me', 'q1', 'question', 'q1'], ['me', 'md1', 'mdBrowser', 'q1'], ['me', 'ap1', 'approval', 'q1'], ['me', 'pl1', 'plan', 'q1'],
            ['me', 'qp1', 'picker', 'q1'], ['w2', 'q2', 'question', 'tom_forge'],
        ], 'every ask the retired user-input panel showed (peqa1); stand-ins and gone windows left out');
        assert.deepEqual(asks[4].data, { title: 'Pick', items: [{ label: 'A' }], canPickMany: false });
        assert.equal(asks[5].session, 's@r1');
    });

    test('QAED-6: a trail record as a journal item', () => {
        const base = { format: 'tom-qa-trail' as const, formatVersion: 1, quest: 'q1', host: 'mbp', run: 'r1', tool: 'tomAi_askUser', time: '2026-11-30T10:00:00Z', title: 'T', file: 'f.qa.yaml' };
        assert.deepEqual(trailItem({ ...base, id: 'q-1', kind: 'question', status: 'answered', questions: ['Q?'], choices: ['A'], answer: { text: 'A', by: 'telegram', at: '2026-11-30T10:01:00Z' }, queueItem: 'i1' }), {
            id: 'q-1', time: '2026-11-30T10:00:00Z', host: 'mbp', quest: 'q1', run: 'r1', queueItemId: 'i1', tool: 'tomAi_askUser', title: 'T', kind: 'question', questions: ['Q?'], choices: ['A'],
            reply: { id: 'q-1-a', time: '2026-11-30T10:01:00Z', host: 'mbp', text: 'A', source: 'telegram' },
        });
        const a = trailItem({ ...base, id: 'g-1', kind: 'answer', status: 'given', tool: 'tomAi_answerUser', text: 'Because.', userQuestion: 'Why?', suggestedPrompts: [{ label: 'Next', text: 'n' }] });
        assert.deepEqual([a.kind, a.answer, a.userQuestion, a.suggestedPrompts], ['answerGiven', 'Because.', 'Why?', ['Next']]);
    });
});
