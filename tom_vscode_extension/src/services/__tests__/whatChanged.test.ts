/**
 * The what-changed prompts and done notifications to the quest keeper (services/whatChanged.ts; collab_execution
 * 02_cex5), over a fake port.
 *
 *   WC-1 each trigger with its default: finished todo on, finished group off, release phase finished on, release
 *        tagged on, merge off; the master switch; the quest layer winning per key
 *   WC-2 the combining: events while a prompt waits go into it; a prompt being sent takes no more; a todo whose
 *        group is in the same prompt is listed once
 *   WC-3 an entry names the todo by id and title, never its commits (keepersize1); the hand-completed mark; the
 *        group, release and phase; a long title is cut
 *   WC-4 the walk's one prompt: a process item's todos are held and sent once at its end; an empty walk sends none
 *   WC-5 a flow-status change and a dependency event never reach the quest keeper
 *   WC-6 a merge and a tag reach the quests whose default resources name the repository; another quest's todo goes
 *        to its quest
 *   WC-7 the bound (keepersize1): a prompt lists at most 100 entries, the newest; the older ones are counted by kind;
 *        a waiting prompt that keeps collecting keeps its stored events bounded too; a group's members and a merge's
 *        commits are capped
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    WHAT_CHANGED_DEFAULTS, WHAT_CHANGED_MAX_ENTRIES, WhatChanged, combineEvents, keepNewest, effectiveWhatChangedSettings, normalizeWhatChangedState, whatChangedEntry, whatChangedPrompt,
    type WhatChangedEvent, type WhatChangedPort, type WhatChangedSettings, type WhatChangedState,
} from '../whatChanged.js';

interface Fake extends WhatChangedPort {
    items: Map<string, { status: string; text: string }>;
    posted: Array<{ quest: string; text: string }>;
    switches: WhatChangedSettings;
    state: WhatChangedState;
}

function fake(switches: Partial<WhatChangedSettings> = {}): Fake {
    let seq = 0;
    const f: Fake = {
        items: new Map(),
        posted: [],
        switches: { ...WHAT_CHANGED_DEFAULTS, ...switches },
        state: normalizeWhatChangedState(undefined),
        quest: () => 'q1',
        settings: () => f.switches,
        readState: () => JSON.parse(JSON.stringify(f.state)) as WhatChangedState,
        writeState: (s) => { f.state = JSON.parse(JSON.stringify(s)) as WhatChangedState; },
        itemStatus: (id) => f.items.get(id)?.status,
        enqueue: async (text) => { const id = `w${++seq}`; f.items.set(id, { status: 'pending', text }); return { id }; },
        updateText: async (id, text) => {
            const item = f.items.get(id);
            if (item?.status !== 'pending') { return false; }
            item.text = text;
            return true;
        },
        postToQuest: (quest, text) => { f.posted.push({ quest, text }); },
        questsNaming: (repo) => (repo === 'tom_ai/core' ? ['core_quest', 'q1'] : []),
        now: () => new Date('2026-12-08T12:00:00Z'),
        log: () => undefined,
    };
    return f;
}

const todo = (id: string, extra: Partial<Extract<WhatChangedEvent, { kind: 'finishedTodo' }>> = {}): WhatChangedEvent =>
    ({ kind: 'finishedTodo', quest: 'q1', todoId: id, title: `Todo ${id}`, commits: [], ...extra });
const group = (id: string, members: string[]): WhatChangedEvent =>
    ({ kind: 'finishedGroup', quest: 'q1', groupId: id, title: `Group ${id}`, members: members.map((m) => ({ id: m, status: 'completed' })) });
const phase: WhatChangedEvent = { kind: 'releasePhaseFinished', quest: 'q1', release: 'tom_uam@1.1.0', phase: 'design', releaseTodo: 'rel1_x-release' };
const tag: WhatChangedEvent = { kind: 'releaseTagged', quest: 'q1', release: 'tom_uam@1.1.0', tag: 'v1.1.0', repository: 'tom_ai/core' };
const merge: WhatChangedEvent = { kind: 'merge', quest: 'q1', repository: 'tom_ai/core', branch: 'main', commits: ['abc123 Fix'] };

describe('what-changed prompts', () => {
    test('WHCH-1: each trigger with its default', async () => {
        assert.deepEqual(WHAT_CHANGED_DEFAULTS, { enabled: true, finishedTodo: true, finishedGroup: false, releasePhaseFinished: true, releaseTagged: true, merge: false });
        const f = fake();
        const w = new WhatChanged(f);
        assert.equal((await w.notify(todo('a1'))).sent, true, 'finished todo: on');
        assert.deepEqual(await w.notify(group('g1', ['a1'])), { sent: false, reason: 'questKeeperNotifications.finishedGroup is off' });
        assert.equal((await w.notify(phase)).sent, true, 'release phase finished: on');
        assert.equal((await w.notify(tag)).sent, true, 'release tagged: on');
        assert.equal((await w.notify(merge)).sent, false, 'merge: off');
        const text = [...f.items.values()][0].text;
        assert.match(text, /Todo completed:\*\* `a1`/);
        assert.match(text, /Release phase finished:\*\* release tom_uam@1\.1\.0, phase design \(release todo `rel1_x-release`\)/);
        assert.match(text, /Release tagged:\*\* release tom_uam@1\.1\.0, tag `v1\.1\.0` in tom_ai\/core/);
        assert.match(text, /Answer with one line of acknowledgement\./);

        const off = new WhatChanged(fake({ enabled: false }));
        assert.deepEqual(await off.notify(todo('a2')), { sent: false, reason: 'questKeeperNotifications.enabled is off' });
        const on = fake({ finishedGroup: true, merge: true });
        const won = new WhatChanged(on);
        assert.equal((await won.notify(group('g1', ['a1']))).sent, true, 'finished group switched on');
        assert.equal((await won.notify(merge)).sent, true, 'merge switched on');
        assert.deepEqual(effectiveWhatChangedSettings({ merge: true, finishedTodo: false }, { finishedTodo: true, enabled: 'yes' }),
            { ...WHAT_CHANGED_DEFAULTS, merge: true, finishedTodo: true }, 'the quest layer wins per key; a non-boolean is ignored');
    });

    test('WHCH-2: the combining', async () => {
        const f = fake({ finishedGroup: true });
        const w = new WhatChanged(f);
        const first = await w.notify(todo('a1'));
        const second = await w.notify(todo('a2'));
        assert.equal(f.items.size, 1, 'one prompt');
        assert.deepEqual([first.sent && first.combined, second.sent && second.combined], [false, true]);
        const one = [...f.items.values()][0];
        assert.match(one.text, /`a1`[\s\S]*`a2`/);
        await w.notify(group('g1', ['a1', 'a2', 'a3']));
        assert.ok(!/Todo completed:\*\* `a1`/.test(one.text), 'a todo whose group is in the prompt is listed once');
        assert.match(one.text, /Group completed:\*\* `g1`[\s\S]*`a1`: completed[\s\S]*`a2`: completed/);
        one.status = 'sending';
        await w.notify(todo('a4'));
        assert.equal(f.items.size, 2, 'a prompt being sent takes no more');
        assert.deepEqual(combineEvents([todo('x'), todo('x')]).length, 1, 'the same todo once');
    });

    test('WHCH-3: an entry names the todo, not its commits', async () => {
        assert.equal(whatChangedEntry(todo('a1', { byHand: true })), '- **Todo completed:** `a1` — Todo a1 (completed by hand)');
        const entry = whatChangedEntry(todo('a2', {
            groups: ['g1'], release: 'tom_uam@1.1.0', phase: 'build',
            commits: [{ repository: 'tom_ai/vscode', commits: ['1a2b3c Add x', '4d5e6f Fix y'] }],
        }));
        assert.equal(entry, '- **Todo completed:** `a2` — Todo a2 (group `g1`) (release tom_uam@1.1.0, phase build)', 'stored commits are not listed');
        assert.ok(!entry.includes('\n'), 'one line per todo');
        const long = whatChangedEntry(todo('a3', { title: 'x'.repeat(500) }));
        assert.ok(long.length < 260 && long.endsWith('…'), 'a long title is cut');
        const w = new WhatChanged(fake());
        assert.equal(w.lastPromptAt(), undefined);
        await w.notify(todo('a1'));
        assert.equal(w.lastPromptAt(), '2026-12-08T12:00:00.000Z');
    });

    test('WHCH-4: the walk\'s one prompt', async () => {
        const f = fake();
        const w = new WhatChanged(f);
        for (const id of ['p1', 'p2', 'p3']) {
            const r = await w.notify(todo(id), { processItem: 'walk-1' });
            assert.deepEqual([r.sent, !r.sent && r.heldForWalk], [false, 'walk-1']);
        }
        assert.equal(f.items.size, 0, 'nothing one by one');
        const end = await w.walkEnded('walk-1');
        assert.equal(end.sent, true);
        assert.equal(f.items.size, 1, 'one prompt at the walk\'s end');
        const text = [...f.items.values()][0].text;
        assert.match(text, /the walk of the process item walk-1 ended/);
        assert.match(text, /`p1`[\s\S]*`p2`[\s\S]*`p3`/);
        assert.equal((await w.walkEnded('walk-1')).sent, false, 'sent once');
        assert.equal((await w.walkEnded('walk-2')).sent, false, 'a walk that completed nothing');
    });

    test('WHCH-5: a flow-status change does not reach the quest keeper', async () => {
        const f = fake();
        const w = new WhatChanged(f);
        const r = await w.notify({ kind: 'flowStatus', quest: 'q1', release: 'tom_uam@1.1.0', detail: 'the release flow is blocked' });
        assert.equal(r.sent, false);
        assert.match((r as { reason: string }).reason, /release_master/);
        assert.equal((await w.notify({ kind: 'dependency', quest: 'q1', detail: 'tom_core 2.0 published' })).sent, false);
        assert.deepEqual([f.items.size, f.posted.length], [0, 0]);
    });

    test('WHCH-6: which quests', async () => {
        const f = fake({ merge: true });
        const w = new WhatChanged(f);
        const r = await w.notify(tag);
        assert.equal(r.sent, true, 'its own quest');
        assert.deepEqual(f.posted.map((p) => p.quest), ['core_quest'], 'the quest naming the repository');
        assert.match(f.posted[0].text, /What changed in the quest `core_quest`/);
        await w.notify(merge);
        assert.deepEqual(f.posted.map((p) => p.quest), ['core_quest', 'core_quest']);
        const other = await w.notify(todo('z1', { quest: 'q9' }));
        assert.equal(other.sent, false);
        assert.equal(f.posted.at(-1)?.quest, 'q9', 'another quest\'s todo goes to its quest');
        assert.equal(whatChangedPrompt('q1', [phase]).split('\n')[0], 'What changed in the quest `q1`:');
    });

    test('WHCH-7: the bound', async () => {
        assert.equal(WHAT_CHANGED_MAX_ENTRIES, 100);
        const many = Array.from({ length: 250 }, (_, i) => todo(`t${i}`));
        const prompt = whatChangedPrompt('q1', [...many, merge]);
        assert.equal((prompt.match(/^- \*\*Todo completed:\*\*/gm) ?? []).length, 99, 'the newest 100 entries: 99 todos and the merge');
        assert.match(prompt, /^- \*\*Earlier, not listed:\*\* 151 todos completed — the todo files and the trail have them\.$/m);
        assert.ok(prompt.includes('`t249`') && !prompt.includes('`t150`'), 'the newest are listed');
        assert.ok(prompt.length < 20_000, `bounded: ${prompt.length} characters`);
        assert.match(whatChangedPrompt('q1', many.slice(0, 3)), /^What changed in the quest `q1`:\n\n- \*\*Todo completed:\*\* `t0`/, 'no count line when nothing is counted');
        // A waiting prompt that collects keeps its stored events bounded.
        const kept = keepNewest(many, { finishedGroup: 2 });
        assert.equal(kept.events.length, 100);
        assert.deepEqual(kept.earlier, { finishedGroup: 2, finishedTodo: 150 });
        const f = fake();
        const w = new WhatChanged(f);
        for (const e of many.slice(0, 120)) { await w.notify(e); }
        assert.equal(f.items.size, 1, 'one waiting prompt');
        assert.equal(f.state.open?.events.length, 100);
        assert.deepEqual(f.state.open?.earlier, { finishedTodo: 20 });
        assert.match([...f.items.values()][0].text, /Earlier, not listed:\*\* 20 todos completed/);
        // Capped lines inside an entry.
        const group: WhatChangedEvent = { kind: 'finishedGroup', quest: 'q1', groupId: 'g', title: 'G', members: Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, status: 'completed' })) };
        assert.match(whatChangedEntry(group), /- … and 10 more members$/);
        assert.match(whatChangedEntry({ ...merge, commits: Array.from({ length: 25 }, (_, i) => `c${i} x`) } as WhatChangedEvent), /- … and 5 more commits$/);
    });
});
